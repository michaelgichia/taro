export function isComplete(values: string[]) {
  return values.every((value) => value.trim().length > 0);
}
