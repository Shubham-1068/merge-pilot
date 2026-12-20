import { Queue, Worker, type JobsOptions, type Processor } from 'bullmq';
import { Redis } from 'ioredis';
import type { QueuePort } from '../../ports/index.js';
import { env } from '../../shared/env.js';
import { bullMqJobId } from './job-id.js';
export const connection=new Redis(env.REDIS_URL,{maxRetriesPerRequest:null});
const names=['ingest','classify','analyze','plan','decide','merge','notify','reconcile','dead-letter'] as const;
export const queues=Object.fromEntries(names.map(name=>[name,new Queue(name,{connection,defaultJobOptions:{attempts:5,backoff:{type:'exponential',delay:1000},removeOnComplete:1000,removeOnFail:5000}})])) as Record<typeof names[number],Queue>;
export class BullQueueAdapter implements QueuePort {async enqueue(name:string,data:{id:string;headSha?:string},opts?:{delay?:number}):Promise<void>{const q=queues[name as keyof typeof queues];if(!q)throw new Error(`Unknown queue ${name}`);if(name==='plan'){await q.add(name,data,{attempts:1,deduplication:{id:bullMqJobId('plan',data.id),keepLastIfActive:true}});return;}await q.add(name,data,{...opts,deduplication:{id:bullMqJobId(name,data.id,data.headSha??'current'),keepLastIfActive:true}} as JobsOptions);}}
export function worker(name:keyof typeof queues,processor:Processor,repositoryId?:string):Worker{return new Worker(name,processor,{connection,concurrency:repositoryId?1:5,...(name==='reconcile'?{limiter:{max:1,duration:1000}}:{})});}

