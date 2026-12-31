import { describe, expect, it } from 'vitest';
import { buildLinkGraph, notesReadByAi } from '../src/utils/linkGraph';

/** 'a>b,c b>c' のような書き方からノートを作る */
const notes = (text: string) =>
  text.split(' ').map((part) => {
    const [id, links = ''] = part.split('>');
    return { id, linkedNoteIds: links ? links.split(',') : [] };
  });
const columns = (text: string, active: string) =>
  buildLinkGraph(notes(text), active).columns.map((column) => column.map((node) => node.id).join());

describe('buildLinkGraph', () => {
  it('places linked notes to the right and linking notes to the left', () => {
    expect(columns('a>b b>c c x>a y>x z', 'a')).toEqual(['y', 'x', 'a', 'b', 'c']);
  });

  it('marks the notes and links the AI follows', () => {
    const graph = buildLinkGraph(notes('a>b b>c c>d d x>a'), 'a');
    expect(graph.columns.flat().filter((node) => node.read).map((node) => node.id)).toEqual(['b', 'c']);
    expect(graph.edges.filter((edge) => edge.followed).map(({ from, to }) => from + to)).toEqual(['ab', 'bc']);
  });

  it('includes a sibling reached through a linking note', () => {
    expect(columns('a x>a,c c', 'a')).toEqual(['x', 'a,c']);
  });

  it('stops at cycles and keeps the edge that closes them', () => {
    const graph = buildLinkGraph(notes('a>b b>c c>a'), 'a');
    expect(graph.columns.flat().filter((node) => !node.passage)).toHaveLength(3);
    expect(graph.edges.map(({ from, to }) => from + to).sort()).toEqual(['ab', 'bc', 'ca']);
  });

  it('draws a mutual link once', () => {
    expect(buildLinkGraph(notes('a>b b>a'), 'a').edges).toEqual([{ from: 'a', to: 'b', mutual: true, via: [], followed: true }]);
  });

  it('ignores missing notes, self links and duplicates', () => {
    const graph = buildLinkGraph(notes('a>a,gone,b,b b'), 'a');
    expect(graph.columns.flat().map((node) => node.id)).toEqual(['a', 'b']);
    expect(graph.edges).toHaveLength(1);
  });

  it('orders a column by the notes it is connected to', () => {
    expect(columns('a>b,c b>e c>d d e', 'a')).toEqual(['a', 'b,c', 'e,d']);
    expect(columns('a>b,c b>e c>d,e d e', 'a')[2]).toBe('e,d');
  });

  it('reserves a passage for a link that crosses another column', () => {
    const graph = buildLinkGraph(notes('a>b b>c c>a'), 'a');
    const edge = graph.edges.find(({ from }) => from === 'b')!;
    expect(edge.via).toHaveLength(1);
    expect(graph.columns[1].map((node) => node.passage)).toEqual([false, true]);
    expect(graph.columns[1][1].id).toBe(edge.via[0]);
  });

  it('returns nothing for an unknown note', () => {
    expect(buildLinkGraph(notes('a'), 'zz')).toEqual({ columns: [], edges: [] });
  });
});

describe('notesReadByAi', () => {
  it('follows links two steps, nearest first', () => {
    expect([...notesReadByAi(notes('a>b,c b>d c>e d>f e f x>a'), 'a')]).toEqual([
      ['b', 'a'], ['c', 'a'], ['d', 'b'], ['e', 'c'],
    ]);
  });

  it('does not repeat notes or return to the current one', () => {
    expect([...notesReadByAi(notes('a>b,c b>a,c c>b'), 'a').keys()]).toEqual(['b', 'c']);
  });

  it('never passes a locked note nor follows its links', () => {
    const list = notes('a>b,s b>t s>u t u');
    expect([...notesReadByAi(list, 'a', new Set(['s', 't'])).keys()]).toEqual(['b']);
    expect([...notesReadByAi(list, 's', new Set(['s', 't'])).keys()]).toEqual([]);
    expect([...notesReadByAi(list, 'a', new Set(['t'])).keys()]).toEqual(['b', 's', 'u']);
  });
});
