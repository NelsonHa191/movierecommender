import { RenderMode, ServerRoute } from '@angular/ssr';

// Rendered in the browser: trending lists change daily, so a build-time snapshot would go stale.
export const serverRoutes: ServerRoute[] = [
  {
    path: '**',
    renderMode: RenderMode.Client
  }
];
