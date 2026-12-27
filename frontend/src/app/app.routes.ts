import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () => import('./features/home/home.component').then((m) => m.HomeComponent),
  },
  {
    path: 'demo',
    data: { demo: true },
    loadComponent: () => import('./features/event/event.component').then((m) => m.EventComponent),
  },
  {
    path: 'e/:slug',
    loadComponent: () => import('./features/event/event.component').then((m) => m.EventComponent),
  },
  {
    path: 'admin',
    loadComponent: () => import('./features/admin/admin.component').then((m) => m.AdminComponent),
  },
  { path: '**', redirectTo: '' },
];
