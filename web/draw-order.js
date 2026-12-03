/** Stable back-to-front permutation. Null when the selection is already at the requested end. */
export function drawOrder(count, selected, front) {
  const picked = [], rest = [];
  for (let i = 0; i < count; i++) (selected.has(i) ? picked : rest).push(i);
  const order = front ? rest.concat(picked) : picked.concat(rest);
  return order.some((i, at) => i !== at) ? order : null;
}
