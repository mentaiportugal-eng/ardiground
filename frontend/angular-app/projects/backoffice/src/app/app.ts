import { RouteProgress } from '../../../../src/app/shared/loading';
import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';

@Component({
  selector: 'bo-root',
  imports: [RouterOutlet, RouteProgress],
  template: '<app-route-progress /><router-outlet />',
})
export class App {}
