import type { Category, ChangedFile } from './model.js';
const defaults = [/\.md$/i, /^docs\//i, /^LICENSE(?:\.|$)/i, /^CONTRIBUTING(?:\.|$)/i, /^CODE_OF_CONDUCT(?:\.|$)/i];
function matches(glob:string,path:string):boolean { let out='';for(let i=0;i<glob.length;i++){const c=glob[i]!;if(c==='*'){if(glob[i+1]==='*'){if(glob[i+2]==='/'){out+='(?:.*/)?';i+=2;}else{out+='.*';i++;}}else out+='[^/]*';}else if(c==='?')out+='.';else out+=/[.+^${}()|[\\]\\]/.test(c)?`\\${c}`:c;}return new RegExp(`^${out}$`,'i').test(path); }
export function isCommentOnly(files:ChangedFile[]):boolean {
 if(!files.length)return false;let sawComment=false;
 for(const file of files){if(!file.patch)return false;for(const line of file.patch.split(/\r?\n/)){if(!/^[+-]/.test(line)||/^(\+\+\+|---)/.test(line))continue;const content=line.slice(1).trim();if(!content)continue;if(!/^(\/\/|\/\*|\*|\*\/|<!--|-->|#)/.test(content))return false;sawComment=true;}}
 return sawComment;
}
export function classifyFiles(files:ChangedFile[],configured:string[]=[]):Category|undefined {if(!files.length)return undefined;if(files.every(file=>defaults.some(pattern=>pattern.test(file.path))||configured.some(glob=>matches(glob,file.path))))return 'NON_FUNCTIONAL';return isCommentOnly(files)?'NON_FUNCTIONAL':undefined;}
