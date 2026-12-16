import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

/** A YAML file of the private repository. A mistake in it is reported with the file name and in plain words. */
export function readYaml<S extends z.ZodType>(file: string, schema: S): z.output<S> {
  const result = schema.safeParse(parse(readFileSync(file, 'utf8')));
  if (!result.success) throw new Error(`${file.split(/[\\/]/).at(-1)}: ${z.prettifyError(result.error)}`);
  return result.data;
}
