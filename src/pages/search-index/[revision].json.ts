import type { APIRoute } from 'astro';
import { searchIndex, searchRevision } from '../../components/newspaper/search-index';

export function getStaticPaths() {
  return [{ params: { revision: searchRevision } }];
}

export const GET: APIRoute = () => new Response(searchIndex, {
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
});
