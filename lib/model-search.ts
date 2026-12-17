export interface ModelMetadata {
  rank?: number;
  label?: string;
}

type Choice = ModelMetadata & { provider: string; name: string } & ({ id: string } | { modelId: string });

/** Display only: never change the order the SDK uses for scope or default selection.
 * Stable ties preserve the caller's grouping and existing name/ID order. */
export function searchModels<T extends Choice>(choices: readonly T[], query: string): T[] {
  const term = query.trim().toLowerCase();
  const words = term.split(/\s+/);
  const matches: { item: T; score: number }[] = [];
  for (const item of choices) {
    let score = 0;
    if (term) {
      const id = "id" in item ? item.id : item.modelId;
      const fields = [`${item.provider}/${id}`, id, item.name, item.provider, item.label ?? ""]
        .map(value => value.toLowerCase());
      if (fields[0] === term) score = -1;
      else if (fields[1] === term || fields[2] === term) score = 0;
      else if (fields.some(value => value.startsWith(term))) score = 1;
      else if (fields.some(value => value.includes(term))) score = 2;
      else if (words.length > 1 && words.every(word => fields.some(value => value.includes(word)))) score = 3;
      else continue;
    }
    matches.push({ item, score });
  }
  return matches.sort((a, b) => a.score - b.score || (a.item.rank ?? 0) - (b.item.rank ?? 0))
    .map(match => match.item);
}
