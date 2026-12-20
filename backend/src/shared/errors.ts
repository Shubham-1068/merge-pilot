export class AppError extends Error { constructor(message: string, readonly code: string, readonly statusCode = 500) { super(message); this.name = 'AppError'; } }
export class ConfigError extends AppError { constructor(message: string) { super(message, 'INVALID_CONFIG', 422); } }
export class StaleHeadError extends AppError { constructor() { super('Analysis is stale for the current pull request head.', 'STALE_HEAD', 409); } }
export class LlmBudgetExceededError extends AppError { constructor() { super('LLM budget exceeded for repository.', 'LLM_BUDGET_EXCEEDED', 429); } }
export interface LlmUsage { model?:string; tokens:number; cost:number; latencyMs:number; }
export class LlmGatewayError extends AppError {
 constructor(readonly code:'NOT_CONFIGURED'|'CIRCUIT_OPEN'|'BUDGET_EXCEEDED'|'INVALID_OUTPUT'|'PROVIDER_FAILURE',message:string,readonly usage:LlmUsage={tokens:0,cost:0,latencyMs:0}){super(message,code);this.name='LlmGatewayError';}
}
