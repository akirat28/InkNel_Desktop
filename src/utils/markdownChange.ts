/** Keep the unchanged prefix and suffix in place when synchronizing Markdown. */
export function markdownChange(before: string, after: string, offset = 0) {
  let start = 0;
  let oldEnd = before.length;
  let newEnd = after.length;
  while (start < oldEnd && start < newEnd && before[start] === after[start]) start++;
  while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  return { from: offset + start, to: offset + oldEnd, insert: after.slice(start, newEnd) };
}
