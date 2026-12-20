import type { NotifierPort,GitHubPort,RepoPort,RepoRef } from '../../ports/index.js';
export class GitHubNotifier implements NotifierPort {
 constructor(private github:GitHubPort,private repos:RepoPort){}
 async alert(repo:RepoRef,type:string,message:string,pr?:{number:number;headSha:string}):Promise<void>{await this.repos.appendAudit({actor:'system',action:`NOTIFY_${type}`,entity:'repository',entityId:repo.id,after:{message,...(pr?{prNumber:pr.number,headSha:pr.headSha}:{})}});if(!pr)return;try{await this.github.comment(repo,pr.number,`**PR queue: ${type}**\n\n${message}`);const conclusion=type==='BLOCKED'?'failure':type==='AUTO_MERGE'?'success':'neutral';await this.github.checkRun(repo,pr.headSha,'PR Merge Queue',conclusion,message);}catch(error){await this.repos.appendAudit({actor:'system',action:'NOTIFY_FAILURE',entity:'pull_request',entityId:String(pr.number),after:{error:error instanceof Error?error.message:'unknown'}});}}
}
