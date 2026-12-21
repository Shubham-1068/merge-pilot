import type { GateResult, PlanCandidate, PullRequest } from '../domain/model.js';
import { classifyFiles } from '../domain/classifier.js';
import { decide } from '../domain/decision.js';
import { evaluateRules, isProtected, configSchema } from '../domain/rules.js';
import { builtInConfig } from '../domain/rules.js';
import { fallbackOrder, validatePlan, type SequencePlan, dependenciesFromText, hunkRanges, overlapGraph } from '../domain/sequencing.js';
import type { ConfigPort, GitHubPort, LlmPort, NotifierPort, QueuePort, RepoPort, RepoRef } from '../ports/index.js';
import { LlmGatewayError, StaleHeadError } from '../shared/errors.js';
import { z } from 'zod';

export class ClassifyPr {
 constructor(private repos:RepoPort,private config:ConfigPort,private notifier:NotifierPort){}
 async execute(prId:string,expectedSha:string):Promise<PullRequest>{const pr=await this.repos.getPullRequest(prId);if(!pr)throw new Error('PR not found');if(pr.headSha!==expectedSha)throw new StaleHeadError();await this.repos.invalidateStaleReviews(prId,pr.headSha);let conf=configSchema.parse(builtInConfig);try{conf=configSchema.parse(await this.config.load(pr.repoId));}catch(error){const message=`Invalid configuration disables automatic merges: ${error instanceof Error?error.message:String(error)}`;await this.repos.appendAudit({actor:'system',action:'INVALID_CONFIG',entity:'pull_request',entityId:prId,after:{headSha:pr.headSha,message}});const repository=await this.repos.getRepo(pr.repoId);if(repository)await this.notifier.alert(repository,'INVALID_CONFIG',message,{number:pr.number,headSha:pr.headSha});}const category=classifyFiles(pr.changedFiles,conf.classification.nonFunctionalPaths);pr.category=category??'FUNCTIONAL';pr.categorySource=category?'paths-or-comment-only':'conservative-fallback';pr.status='CLASSIFIED';await this.repos.savePullRequest(pr);await this.repos.saveAnalysis({prId,headSha:pr.headSha,kind:'CLASSIFICATION',result:{category:pr.category,source:pr.categorySource}});await this.repos.appendAudit({actor:'system',action:'PR_CLASSIFIED',entity:'pull_request',entityId:pr.id,after:{category:pr.category,headSha:pr.headSha}});return pr;}
}
const sequenceOrderSchema=z.object({order:z.array(z.number().int())});
const sequenceOrderJsonSchema={type:'object',properties:{order:{type:'array',items:{type:'integer'}}},required:['order'],additionalProperties:false};
const safetyReviewSchema=z.preprocess((value)=>{
 if(value&&typeof value==='object'&&!Array.isArray(value)){
  const obj=value as Record<string,unknown>;
  const rawVerdict=typeof obj.verdict==='string'?obj.verdict.toUpperCase():'';
  const verdict=rawVerdict==='APPROVE'||rawVerdict==='REJECT'?rawVerdict:undefined;
  if(verdict){
   return {
    verdict,
    reason: typeof obj.reason==='string'&&obj.reason.trim()?obj.reason.trim().slice(0,80):verdict==='APPROVE'?'LLM approved.':'LLM rejected.',
    confidence: typeof obj.confidence==='number'?obj.confidence:1,
   };
  }
 }
 const text=typeof value==='string'?value:JSON.stringify(value??'');
 const approve=/\bAPPROVE\b/i.test(text);
 const reject=/\bREJECT\b/i.test(text);
 const verdict=approve&&!reject?'APPROVE':reject&&!approve?'REJECT':undefined;
 return {verdict,reason:verdict==='APPROVE'?'LLM approved.':'LLM rejected.',confidence:1};
},z.object({verdict:z.enum(['APPROVE','REJECT']),reason:z.string().min(1).max(80),confidence:z.number().min(0).max(1)}));
const MAX_SAFETY_CONTEXT_CHARS=2000;
export class EvaluateNonFunctional {
 constructor(private llm:LlmPort,private repos:RepoPort,private config:ConfigPort,private notify:NotifierPort,private github:GitHubPort,private queue?:QueuePort){}
 async execute(prId:string,repo:RepoRef):Promise<void>{
  const pr=await this.repos.getPullRequest(prId);if(!pr)throw new Error('PR not found');if(pr.category!=='NON_FUNCTIONAL'){pr.status='AWAITING_REVIEW';await this.repos.savePullRequest(pr);return;}
  let conf;try{conf=configSchema.parse(await this.config.load(pr.repoId));}catch(error){pr.status='AWAITING_REVIEW';await this.repos.savePullRequest(pr);await this.repos.createReviewItem({prId,headSha:pr.headSha,queue:'SPLIT_VERDICT'});const message=`Invalid configuration disables automatic merging: ${error instanceof Error?error.message:String(error)}`;await this.repos.saveDecision({prId,headSha:pr.headSha,rulesVerdict:'ERROR',llmVerdict:'SKIPPED',outcome:'SPLIT_REVIEW',reasons:[message]});await this.repos.appendAudit({actor:'system',action:'INVALID_CONFIG',entity:'pull_request',entityId:prId,after:{headSha:pr.headSha,message}});await this.notify.alert(repo,'INVALID_CONFIG',message,{number:pr.number,headSha:pr.headSha});return;}
  pr.status='ANALYZING';await this.repos.savePullRequest(pr);
  const rules=await Promise.resolve().then(async()=>{const result=evaluateRules(pr,conf);if(result.verdict!=='APPROVE')return result;if(!await this.github.branchProtectionSatisfied(repo,pr.baseBranch??repo.defaultBranch,pr.headSha,pr.number))return {verdict:'REJECT' as const,reasons:['Branch protection requirements are not satisfied.']};return result;}).catch(error=>({verdict:'ERROR' as const,reasons:['Rules evaluation failed.'],error:String(error)}));
  let safety:GateResult={verdict:'REJECT',reasons:['Safety review was skipped because deterministic rules did not approve the PR.']};
  let confidence=0;
  let safetyMetadata:{model:string;tokens:number;cost:number;latencyMs:number}|undefined;
  let safetyStatus:'SKIPPED'|'COMPLETED'|'FAILED'='SKIPPED';
  let skipReason='Safety review was skipped because deterministic rules did not approve the PR.';
  if(rules.verdict==='APPROVE'&&!rules.error){
   if((await this.repos.getPullRequest(prId))?.headSha!==pr.headSha)throw new StaleHeadError();
   const user=JSON.stringify({files:pr.changedFiles.map(({path,patch})=>({path,patch}))});
   if(user.length<=MAX_SAFETY_CONTEXT_CHARS&&pr.changedFiles.every(file=>Boolean(file.patch))){
    const model=conf.llm.models.safety||builtInConfig.llm.models.safety;
    try{
     const result=await this.llm.complete({task:'safety',repoId:pr.repoId,promptVersion:'safety.v1',model,system:'',user,schema:safetyReviewSchema,maxTokens:48});
     safety={verdict:result.value.verdict,reasons:[result.value.reason]};confidence=result.value.confidence;safetyStatus='COMPLETED';safetyMetadata={model:result.model,tokens:result.tokens,cost:result.cost,latencyMs:result.latencyMs};
    }catch(error){
     if(!(error instanceof LlmGatewayError))throw error;
     safety={verdict:'ERROR',reasons:[`Safety review unavailable: ${error.message}`],error:error.code};safetyStatus='FAILED';safetyMetadata={model:error.usage.model??model,tokens:error.usage.tokens,cost:error.usage.cost,latencyMs:error.usage.latencyMs};
    }
   }else{
    skipReason='Safety review was skipped because the diff is missing or exceeds the 2,000-character context limit.';
    safety={verdict:'REJECT',reasons:[skipReason]};
   }
  }
  await this.repos.saveAnalysis({prId,headSha:pr.headSha,kind:'RULES',result:rules});
  await this.repos.saveAnalysis({prId,headSha:pr.headSha,kind:'SAFETY',result:safetyStatus==='COMPLETED'?{status:safetyStatus,...safety,confidence}:{status:safetyStatus,...safety,...(safetyStatus==='SKIPPED'?{reason:skipReason}:{})},model:safetyMetadata?.model??'not_called',promptVersion:safetyStatus==='SKIPPED'?'safety.skipped.v1':'safety.v1',tokens:safetyMetadata?.tokens??0,cost:safetyMetadata?.cost??0,latencyMs:safetyMetadata?.latencyMs??0});
  if((await this.repos.getPullRequest(prId))?.headSha!==pr.headSha)throw new StaleHeadError();
  const decision=decide(pr.category,rules,safety,isProtected(pr.changedFiles,conf),confidence,conf.llm.minConfidence);
  await this.repos.saveDecision({prId,headSha:pr.headSha,rulesVerdict:rules.verdict,llmVerdict:safetyStatus==='COMPLETED'?safety.verdict:safetyStatus,outcome:decision.outcome,reasons:decision.reasons});
  pr.status=decision.outcome==='AUTO_MERGE'?'AUTO_MERGE_APPROVED':decision.outcome==='BLOCKED'?'BLOCKED':'AWAITING_REVIEW';
  await this.repos.savePullRequest(pr);
  if(decision.outcome==='SPLIT_REVIEW')await this.repos.createReviewItem({prId,headSha:pr.headSha,queue:'SPLIT_VERDICT'});
  if(decision.outcome==='BLOCKED')await this.repos.createReviewItem({prId,headSha:pr.headSha,queue:'BLOCKED'});
  await this.repos.appendAudit({actor:'system',action:'PR_DECIDED',entity:'pull_request',entityId:prId,after:decision});
  const contextRef={number:pr.number,headSha:pr.headSha};
  if(decision.outcome==='AUTO_MERGE'&&conf.merge.dryRun)await this.notify.alert(repo,'DRY_RUN',`PR #${pr.number} passed deterministic rules and LLM safety. Dry run is on; no merge was performed.`,contextRef);
  if(decision.outcome==='AUTO_MERGE'&&!conf.merge.dryRun)await this.queue?.enqueue('merge',{id:prId,headSha:pr.headSha});
  if(decision.outcome!=='AUTO_MERGE')await this.notify.alert(repo,decision.outcome,`PR #${pr.number}: ${decision.reasons.join(' ')}`,contextRef);
 }
}
export class BuildMergePlan {
 constructor(private llm:LlmPort,private repos:RepoPort,private github:GitHubPort,private notifier:NotifierPort,private config:ConfigPort){}
 private planFromOrder(order:number[],candidates:PlanCandidate[],conflicts:ReturnType<typeof overlapGraph>):SequencePlan{
  const byNumber=new Map(candidates.map(candidate=>[candidate.number,candidate]));
  const batches:number[][]=[];
  for(const number of order){
   const candidate=byNumber.get(number)!;
   const current=batches[batches.length-1];
   const canJoin=Boolean(current?.every(otherNumber=>{
    const other=byNumber.get(otherNumber)!;
    const dependent=candidate.dependencies.includes(otherNumber)||other.dependencies.includes(number);
    const conflict=conflicts[number]?.[otherNumber]??conflicts[otherNumber]?.[number];
    return !dependent&&(!conflict||conflict.risk===0);
   }));
   if(canJoin)current!.push(number);else batches.push([number]);
  }
  return {
   order,
   batches,
   rationale:Object.fromEntries(order.map(number=>[number,'AI ordering with deterministic safe batching.'])),
   expectedRebaseBurden:Object.fromEntries(order.map(number=>[number,0])),
  };
 }
 async execute(repo:RepoRef,prs:PullRequest[]):Promise<SequencePlan>{
  let conf;try{conf=configSchema.parse(await this.config.load(repo.id));}catch(error){conf=builtInConfig;await this.notifier.alert(repo,'INVALID_CONFIG',`Invalid configuration disables automatic merges: ${error instanceof Error?error.message:String(error)}`);}
  const candidates:PlanCandidate[]=prs.filter(p=>p.category==='FUNCTIONAL').map(p=>({number:p.number,dependencies:dependenciesFromText(`${p.title} ${p.body??''}`),ciStatus:p.ciStatus,files:p.changedFiles.map(f=>f.path),hunks:Object.fromEntries(p.changedFiles.filter(f=>f.patch).map(f=>[f.path,hunkRanges(f.patch!)])),additions:p.additions,deletions:p.deletions,ageHours:p.createdAt?Math.max(0,(Date.now()-Date.parse(p.createdAt))/3600000):0,labels:p.labels??[],author:p.author,title:p.title}));
  const conflicts=overlapGraph(candidates);let plan:SequencePlan|undefined;let sequenceMeta:{model:string;tokens:number;cost:number;latencyMs:number}|undefined;let sequenceModel=candidates.length?'deterministic-fallback':'not_called';let sequenceTokens=0;let sequenceCost=0;let sequenceLatency=0;
  if(candidates.length>1){try{const overlaps=Object.entries(conflicts).flatMap(([number,edges])=>Object.entries(edges).filter(([,edge])=>edge.risk>0).map(([other,edge])=>({prs:[Number(number),Number(other)],risk:edge.risk})));const result=await this.llm.complete({task:'sequencing',repoId:repo.id,promptVersion:'sequence.v1',model:conf.llm.models.sequencing,system:'Return only JSON: {"order":[number,...]}.',user:JSON.stringify({prs:candidates.map(({number,dependencies,ciStatus,additions,deletions,ageHours})=>({number,dependencies,ciStatus,additions,deletions,ageHours})),overlaps}),schema:sequenceOrderSchema,jsonSchema:sequenceOrderJsonSchema,maxTokens:Math.min(512,24+candidates.length*8)});sequenceModel=result.model;sequenceTokens=result.tokens;sequenceCost=result.cost;sequenceLatency=result.latencyMs;const proposed=this.planFromOrder(result.value.order,candidates,conflicts);if(validatePlan(proposed,candidates).length===0){plan=proposed;sequenceMeta={model:sequenceModel,tokens:sequenceTokens,cost:sequenceCost,latencyMs:sequenceLatency};}}catch(error){if(!(error instanceof LlmGatewayError))throw error;sequenceModel=error.usage.model??sequenceModel;sequenceTokens+=error.usage.tokens;sequenceCost+=error.usage.cost;sequenceLatency+=error.usage.latencyMs;}}
  if(!plan){const order=fallbackOrder(candidates);plan={order,batches:order.map(n=>[n]),rationale:Object.fromEntries(order.map(n=>[n,'Deterministic dependency and overlap fallback.'])),expectedRebaseBurden:Object.fromEntries(order.map(n=>[n,0]))};}
  for(const pr of prs.filter(candidate=>candidate.category==='FUNCTIONAL')){await this.repos.saveAnalysis({prId:pr.id,headSha:pr.headSha,kind:'OVERLAP',result:conflicts});await this.repos.saveAnalysis({prId:pr.id,headSha:pr.headSha,kind:'SEQUENCE',result:plan,model:sequenceMeta?.model??sequenceModel,promptVersion:'sequence.v1',tokens:sequenceMeta?.tokens??sequenceTokens,cost:sequenceMeta?.cost??sequenceCost,latencyMs:sequenceMeta?.latencyMs??sequenceLatency});}
  const planId=await this.repos.saveMergePlan(repo.id,plan);await this.repos.createReviewItem({planId,queue:'PLAN'});await this.repos.appendAudit({actor:'system',action:'MERGE_PLAN_PROPOSED',entity:'repository',entityId:repo.id,after:plan});
  for(let i=0;i<plan.order.length;i++){const number=plan.order[i]!;const pr=prs.find(candidate=>candidate.number===number);await this.github.comment(repo,number,`Functional PR queue position ${i+1}/${plan.order.length}. This plan requires maintainer approval; the system will not auto-merge functional PRs.`);await this.notifier.alert(repo,'PLAN_READY',`Functional PR plan ready; #${number} is position ${i+1}.`,pr?{number,headSha:pr.headSha}:undefined);}return plan;
 }
}
export class ExecuteMerge {
 constructor(private github:GitHubPort,private repos:RepoPort,private config:ConfigPort,private notifier:NotifierPort,private globalKillSwitch:()=>boolean,private maxMergesPerHour=10,private queue?:QueuePort){}
 async execute(prId:string,repo:RepoRef,maintainerTriggered=false,maintainerLogin='maintainer'):Promise<'MERGED'|'REVIEW'>{
  const pr=await this.repos.getPullRequest(prId);if(!pr)throw new Error('PR not found');if(pr.category==='FUNCTIONAL'&&!maintainerTriggered)throw new Error('Functional PRs require an explicit maintainer merge action.');
  const routeToReview=async(reason:string):Promise<'REVIEW'>=>{pr.status='AWAITING_REVIEW';await this.repos.savePullRequest(pr);await this.repos.createReviewItem({prId,headSha:pr.headSha,queue:'SPLIT_VERDICT'});await this.repos.appendAudit({actor:'system',action:'MERGE_PRECONDITION_FAILED',entity:'pull_request',entityId:prId,after:{headSha:pr.headSha,reason}});await this.notifier.alert(repo,'SPLIT_REVIEW',`PR #${pr.number} needs review before it can be merged: ${reason}`,{number:pr.number,headSha:pr.headSha});return 'REVIEW';};
  if(this.globalKillSwitch()||repo.paused)throw new Error('Merge kill switch is active or repository is paused.');if(await this.repos.countMergesLastHour(repo.id)>=this.maxMergesPerHour)throw new Error('Repository hourly merge limit reached.');
  const conf=configSchema.parse(await this.config.load(repo.id));if(conf.merge.dryRun&&!maintainerTriggered)throw new Error('Dry run is enabled.');
  const live=await this.github.getPullRequest(repo,pr.number);if(live.state==='closed'&&live.merged){pr.status='MERGED';await this.repos.savePullRequest(pr);await this.repos.appendAudit({actor:'system',action:'MERGE_COMPLETED',entity:'pull_request',entityId:prId,after:{headSha:pr.headSha,reconciled:true}});await this.repos.appendAudit({actor:'system',action:'MERGE_COMPLETED',entity:'repository',entityId:repo.id,after:{prId,headSha:pr.headSha,reconciled:true}});await this.notifier.alert(repo,'MERGE_DONE',`PR #${pr.number} merged.`,{number:pr.number,headSha:pr.headSha});await this.queue?.enqueue('plan',{id:repo.id});return 'MERGED';}if(live.state!=='open'||live.draft||live.headSha!==pr.headSha)throw new StaleHeadError();
  const files=await this.github.listFiles(repo,pr.number);live.changedFiles=files;live.ciStatus=await this.github.getChecks(repo,live.headSha);
  if(live.mergeableState.toLowerCase()==='dirty')return routeToReview('GitHub reports merge conflicts on the current pull request head.');
  if(isProtected(files,conf))return routeToReview('Live merge preconditions failed.');
  if(!maintainerTriggered&&evaluateRules({...pr,...live,changedFiles:files,ciStatus:live.ciStatus},conf).verdict!=='APPROVE')return routeToReview('Current rules no longer approve this pull request.');
  if(maintainerTriggered&&conf.merge.requireChecksGreen&&live.ciStatus!=='green')return routeToReview('Required checks are not green.');
  const approvalCount=pr.category==='FUNCTIONAL'?await this.github.getApprovalCount(repo,pr.number):conf.merge.minApprovals;if(approvalCount<conf.merge.minApprovals)return routeToReview(`This functional PR needs ${conf.merge.minApprovals} approval(s); GitHub currently reports ${approvalCount}.`);if(!await this.github.branchProtectionSatisfied(repo,live.baseBranch??repo.defaultBranch,live.headSha,pr.number))return routeToReview('GitHub branch protection requirements are not satisfied. Check required reviews, code owner reviews, and status checks.');
  if(pr.category!=='NON_FUNCTIONAL'&&!maintainerTriggered)throw new Error('Only approved non-functional PRs can auto-merge.');if(pr.status!=='AUTO_MERGE_APPROVED'&&pr.status!=='MERGING'&&!maintainerTriggered)throw new Error('No current auto-merge decision permits this merge.');
  const previous=pr.status;pr.status='MERGING';await this.repos.savePullRequest(pr);await this.repos.appendAudit({actor:maintainerTriggered?maintainerLogin:'system',action:'MERGE_STARTED',entity:'pull_request',entityId:prId,before:{status:previous},after:{status:pr.status,headSha:pr.headSha}});
  let mergeConfirmedByRead=false;try{await this.github.merge(repo,pr.number,pr.headSha,conf.merge.method);}catch(error){let observed:PullRequest|undefined,reconciliationError:string|undefined;try{observed=await this.github.getPullRequest(repo,pr.number);}catch(readError){reconciliationError=readError instanceof Error?readError.message:String(readError);}if(observed?.state==='closed'&&observed.merged){mergeConfirmedByRead=true;}else{pr.status='AWAITING_REVIEW';await this.repos.savePullRequest(pr);await this.repos.createReviewItem({prId,headSha:pr.headSha,queue:'SPLIT_VERDICT'});const reason=`GitHub merge could not be confirmed: ${error instanceof Error?error.message:String(error)}${reconciliationError?` Reconciliation failed: ${reconciliationError}`:''}`;await this.repos.appendAudit({actor:'system',action:'MERGE_FAILED',entity:'pull_request',entityId:prId,after:{headSha:pr.headSha,reason}});await this.notifier.alert(repo,'MERGE_FAILURE',`PR #${pr.number} could not be confirmed as merged and was sent for human review.`,{number:pr.number,headSha:pr.headSha});return 'REVIEW';}}pr.status='MERGED';await this.repos.savePullRequest(pr);await this.repos.appendAudit({actor:'system',action:'MERGE_COMPLETED',entity:'pull_request',entityId:prId,after:{headSha:pr.headSha,...(mergeConfirmedByRead?{reconciled:true}:{})}});await this.repos.appendAudit({actor:'system',action:'MERGE_COMPLETED',entity:'repository',entityId:repo.id,after:{prId,headSha:pr.headSha,...(mergeConfirmedByRead?{reconciled:true}:{})}});await this.notifier.alert(repo,'MERGE_DONE',`PR #${pr.number} merged.`,{number:pr.number,headSha:pr.headSha});
  const mergedPaths=new Set(files.map(f=>f.path));for(const remaining of await this.github.listPullRequests(repo)){if(remaining.number===pr.number||remaining.draft)continue;const current=await this.github.getPullRequest(repo,remaining.number);const remainingFiles=await this.github.listFiles(repo,remaining.number);remaining.headSha=current.headSha;remaining.changedFiles=remainingFiles;remaining.ciStatus=await this.github.getChecks(repo,current.headSha);if(remainingFiles.some(f=>mergedPaths.has(f.path))){remaining.status='AWAITING_REVIEW';await this.repos.savePullRequest(remaining);await this.repos.createReviewItem({prId:remaining.id,headSha:current.headSha,queue:'SPLIT_VERDICT'});await this.notifier.alert(repo,'SPLIT_REVIEW',`PR #${remaining.number} overlaps the merged change and needs review.`,{number:remaining.number,headSha:current.headSha});continue;}try{await this.github.updateBranch(repo,remaining.number);}catch{await this.notifier.alert(repo,'MERGE_FAILURE',`Could not safely update branch for PR #${remaining.number}.`,{number:remaining.number,headSha:current.headSha});}}
  await this.queue?.enqueue('plan',{id:repo.id});return 'MERGED';
 }
}
export class IngestWebhook {constructor(private repos:RepoPort,private queue:QueuePort){} async execute(deliveryId:string,event:string,payload:unknown,prId:string,headSha:string):Promise<boolean>{const fresh=await this.repos.saveWebhook(deliveryId,event,payload);if(!fresh)return false;await this.queue.enqueue('ingest',{id:prId,headSha});return true;}}









