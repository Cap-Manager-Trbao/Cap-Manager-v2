/**
 * Lightweight external slice store & stable array order helpers for O(1) table cell updates.
 */

export function createSliceStore(initialState) {
  let state = initialState;
  const listeners = new Set();

  return {
    getSnapshot: () => state,
    setState: (nextState) => {
      if (Object.is(state, nextState)) return;
      state = nextState;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Preserve previous sorted array reference when every item at each index is identical by reference.
 * Prevents rebuilding Ant Design Table columns when cell values change without altering member order.
 */
export function stabilizeArrayByElementRef(prevList, nextList) {
  if (!Array.isArray(prevList) || !Array.isArray(nextList)) return nextList;
  if (prevList.length !== nextList.length) return nextList;
  for (let i = 0; i < prevList.length; i++) {
    if (prevList[i] !== nextList[i]) return nextList;
  }
  return prevList;
}
