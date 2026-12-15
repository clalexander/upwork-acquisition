/** Upwork text is data: it is fenced and cannot close its own fence. */
export function untrusted(name: string, value: unknown): string {
  return `<${name} source="upwork" trust="data_only">\n${render(value).replaceAll(`</${name}>`, '')}\n</${name}>`;
}

export function trusted(name: string, value: unknown): string {
  return `<${name}>\n${render(value)}\n</${name}>`;
}

const render = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value, null, 1));
