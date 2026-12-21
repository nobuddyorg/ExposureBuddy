import { readFileSync } from 'node:fs';

export const source = readFileSync(
  new URL('../../public/sw.js', import.meta.url),
  'utf8',
);

/** The line of sw.js that declares `name`. */
export function extractConstant(name: string): string {
  const start = source.indexOf(`\nconst ${name} = `);
  if (start < 0) throw new Error(`${name} not found in sw.js`);
  return source.slice(start + 1, source.indexOf('\n', start + 1) + 1);
}

// sw.js is a plain script with no import path, so its decision functions are evaluated from raw source.
export function extractFunction(name: string): string {
  const start = [`\nfunction ${name}(`, `\nasync function ${name}(`]
    .map((signature) => source.indexOf(signature))
    .find((index) => index >= 0);
  if (start === undefined) throw new Error(`${name} not found in sw.js`);
  const end = source.indexOf('\n}', start + 1) + 2;
  return source.slice(start + 1, end);
}

export function load<T>(name: string, preamble = ''): T {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- sw.js exports nothing; evaluating its source is the only way in
  const factory = new Function(
    `${preamble}\n${extractFunction(name)}\nreturn ${name};`,
  ) as () => T;
  return factory();
}
