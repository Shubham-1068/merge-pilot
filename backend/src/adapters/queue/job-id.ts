export function bullMqJobId(...parts: Array<string | number>): string {
  return parts.map(part => String(part).replace(/:/g, '_')).join('-');
}
