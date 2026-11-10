import { RouteProgress } from './shared/loading';
import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouteProgress],
  template: '<app-route-progress /><router-outlet />',
})
export class App {}
