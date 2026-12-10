import { handle } from '../../src/server/guestbook/handler';
import type { Env } from '../../src/server/guestbook/core';
export const onRequest: PagesFunction<Env> = ({request,env,next}) => {
  const path = new URL(request.url).pathname;
  if (path.startsWith('/api/guestbook/') || path.startsWith('/api/admin/guestbook/')) return handle(request,env);
  return next();
};
