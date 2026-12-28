import path from 'node:path';

/** The full path of a file directly inside folder, or null if name leaves it. */
export function containedPath(folder: string, name: string) {
  const file = path.resolve(folder, name);
  return path.dirname(file) === path.resolve(folder) ? file : null;
}
