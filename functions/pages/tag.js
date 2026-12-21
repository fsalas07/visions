import { renderFilterSsr } from '../_lib/filter-page.js';

export function onRequestGet(context) {
  return renderFilterSsr({ ...context, kind: 'tag' });
}

export const onRequestHead = onRequestGet;
