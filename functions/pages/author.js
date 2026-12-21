import { renderFilterSsr } from '../_lib/filter-page.js';

export function onRequestGet(context) {
  return renderFilterSsr({ ...context, kind: 'author' });
}

export const onRequestHead = onRequestGet;
