import { Worker } from 'bullmq';
import { connection,queues,BullQueueAdapter } from '../adapters/queue/bullmq.js';
import { PostgresRepo,sql } from '../adapters/persistence/postgres-repo.js';
import { withRepositoryLock } from '../adapters/persistence/postgres-repository-lock.js';
import { PostgresLlmBudget } from '../adapters/persistence/postgres-llm-budget.js';
import { env } from '../shared/env.js';
import { GitHubClient } from '../adapters/github/client.js';
import { GitHubNotifier } from '../adapters/notify/github-notifier.js';
import { NvidiaAdapter } from '../adapters/llm/nvidia.js';
import { ConfigLoader } from '../adapters/config/loader.js';
import { ClassifyPr,EvaluateNonFunctional,BuildMergePlan,ExecuteMerge } from '../application/use-cases.js';
import { bullMqJobId } from '../adapters/queue/job-id.js';
import type { RepoRef } from '../ports/index.js';
const nvidiaRequestSlotScript=`local clock=redis.call('TIME')
local now=tonumber(clock[1])*1000+math.floor(tonumber(clock[2])/1000)
local interval=tonumber(ARGV[1])
local nextAt=tonumber(redis.call('GET',KEYS[1]) or '0')
local wait=nextAt-now
if wait>0 then return wait end
redis.call('SET',KEYS[1],now+interval,'PX',interval*2)
return 0`;
const waitForNvidiaRequestSlot=async()=>{const interval=Math.ceil(60_000/env.NVIDIA_REQUESTS_PER_MINUTE);for(;;){const wait=Number(await connection.eval(nvidiaRequestSlotScript,1,'pr-merge-queue:nvidia:request-slot',interval));if(!Number.isFinite(wait)||wait<0)throw new Error('Invalid NVIDIA request slot delay returned by Redis.');if(wait===0)return;await new Promise<void>(resolve=>setTimeout(resolve,wait));}};
const fallbackModels=env.NVIDIA_FALLBACK_MODELS.split(',').map(s=>s.trim()).filter(Boolean);
const repos=new PostgresRepo(),github=new GitHubClient(env.GITHUB_APP_ID??'',env.GITHUB_PRIVATE_KEY??''),llm=new NvidiaAdapter(env.NVIDIA_API_KEY,{'*':env.LLM_BUDGET_USD_PER_REPO},env.LLM_TOKEN_BUDGET_PER_REPO,new PostgresLlmBudget(),env.NVIDIA_INPUT_USD_PER_MILLION_TOKENS,env.NVIDIA_OUTPUT_USD_PER_MILLION_TOKENS,waitForNvidiaRequestSlot,fallbackModels),queue=new BullQueueAdapter(),notifier=new GitHubNotifier(github,repos);
const config=new ConfigLoader({read:async(repoId,path)=>{const repository=await repos.getRepo(repoId);return repository?github.getFileContent(repository,path):undefined;}});
const fresh=async(id:string,headSha?:string)=>{if(!headSha)return true;const pr=await repos.getPullRequest(id);return Boolean(pr&&pr.headSha===headSha);};
const processors:Record<string,(job:any)=>Promise<unknown>>={
 ingest:async job=>{const current=await repos.getPullRequest(job.data.id);if(!current)return;const repository=await repos.getRepo(current.repoId);if(!repository)return;const live=await github.getPullRequest(repository,current.number);if(job.data.headSha&&live.headSha!==job.data.headSha)return;if(live.draft||live.fork||live.state!=='open')return;live.status=current.headSha!==live.headSha?'STALE':current.status;live.changedFiles=await github.listFiles(repository,live.number);live.ciStatus=await github.getChecks(repository,live.headSha);await repos.savePullRequest(live);await queues.classify.add('classify',{id:live.id,headSha:live.headSha},{jobId:bullMqJobId(live.id,live.headSha)});},
 classify:async job=>{if(!await fresh(job.data.id,job.data.headSha))return;const pr=await new ClassifyPr(repos,config,notifier).execute(job.data.id,job.data.headSha);await queue.enqueue('plan',{id:pr.repoId});if(pr.category==='NON_FUNCTIONAL')await queues.analyze.add('analyze',{id:pr.id,headSha:pr.headSha},{attempts:1,jobId:bullMqJobId(pr.id,pr.headSha)});},
 analyze:async job=>{if(!await fresh(job.data.id,job.data.headSha))return;const pr=await repos.getPullRequest(job.data.id);if(!pr)return;const repository=await repos.getRepo(pr.repoId);if(!repository)return;await new EvaluateNonFunctional(llm,repos,config,notifier,github,queue).execute(pr.id,repository);},
 plan:async job=>{const repository=await repos.getRepo(job.data.id);if(!repository)return;const prs=await github.listPullRequests(repository);for(const pr of prs){if(pr.draft||pr.fork)continue;const stored=await repos.getPullRequest(pr.id);pr.changedFiles=await github.listFiles(repository,pr.number);pr.ciStatus=await github.getChecks(repository,pr.headSha);if(stored?.headSha===pr.headSha){if(stored.category)pr.category=stored.category;if(stored.categorySource)pr.categorySource=stored.categorySource;pr.status=stored.status;}else{pr.category='FUNCTIONAL';pr.categorySource='conservative-plan-reconciliation';}await repos.savePullRequest(pr);}try{await new BuildMergePlan(llm,repos,github,notifier,config).execute(repository,prs);}catch(error){await notifier.alert(repository,'INVALID_CONFIG',`Merge plan could not be built: ${error instanceof Error?error.message:String(error)}`);throw error;}},
 merge:async job=>{const pr=await repos.getPullRequest(job.data.id);if(!pr||!await fresh(pr.id,job.data.headSha))return;const repository=await repos.getRepo(pr.repoId);if(!repository)return;await new ExecuteMerge(github,repos,config,notifier,()=>env.GLOBAL_KILL_SWITCH==='true',env.MAX_MERGES_PER_HOUR,queue).execute(pr.id,repository);},
 reconcile:async()=>{const rows=await sql`select id,owner,name,installation_id,default_branch,paused from repositories where status='active'`;for(const row of rows){const repository:RepoRef={id:String(row.id),owner:String(row.owner),name:String(row.name),installationId:Number(row.installation_id),defaultBranch:String(row.default_branch),paused:Boolean(row.paused)};const livePrs=await github.listPullRequests(repository);const liveNumbers=new Set(livePrs.map(pr=>pr.number));let needsPlan=false;for(const pr of livePrs){if(pr.draft||pr.fork)continue;const stored=await repos.getPullRequest(pr.id);pr.changedFiles=await github.listFiles(repository,pr.number);pr.ciStatus=await github.getChecks(repository,pr.headSha);const changed=!stored||stored.headSha!==pr.headSha||stored.ciStatus!==pr.ciStatus||stored.state!==pr.state||stored.mergeableState!==pr.mergeableState;if(stored&&stored.headSha===pr.headSha){if(stored.category)pr.category=stored.category;if(stored.categorySource)pr.categorySource=stored.categorySource;pr.status=stored.status;}else{pr.status='STALE';needsPlan=true;}if(!stored){needsPlan=true;}if(changed){await repos.savePullRequest(pr);await queues.ingest.add('ingest',{id:pr.id,headSha:pr.headSha},{jobId:bullMqJobId('reconcile',pr.id,pr.headSha)});}}const old=await sql`select id,number from pull_requests where repo_id=${repository.id} and state='open'`;for(const entry of old)if(!liveNumbers.has(Number(entry.number))){const closed=await repos.getPullRequest(String(entry.id));if(closed){closed.state='closed';closed.status='CLOSED';await repos.savePullRequest(closed);needsPlan=true;}}if(needsPlan)await queue.enqueue('plan',{id:repository.id});}}
};
for(const [name,processor] of Object.entries(processors)){const instance=new Worker(name,async job=>{if(name==='plan'||name==='merge'){const pr=name==='merge'?await repos.getPullRequest(String(job.data.id)):undefined;const repoId=name==='plan'?String(job.data.id):pr?.repoId;if(repoId)return withRepositoryLock(repoId,()=>processor(job));}return processor(job);},{connection,concurrency:1,...(name==='plan'?{limiter:{max:env.NVIDIA_REQUESTS_PER_MINUTE,duration:60_000}}:{})});instance.on('failed',(job,error)=>{console.error('Worker job failed',{queue:name,jobId:job?.id,error:error.message});if(job)void queues['dead-letter'].add(name,{id:String(job.data.id??''),headSha:String(job.data.headSha??'')},{jobId:bullMqJobId(name,String(job.id),'dead')}).catch(deadLetterError=>console.error('Could not enqueue dead-letter job',{queue:name,jobId:job.id,error:deadLetterError instanceof Error?deadLetterError.message:String(deadLetterError)}));});}
setInterval(()=>{void queues.reconcile.add('reconcile',{}, {repeat:{every:60_000},jobId:'reconciliation'});},60_000).unref();
console.info('PR queue workers started.');





