import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, TitleStrategy, withComponentInputBinding } from '@angular/router';
import { routes } from './app.routes';
import { aiUsageInterceptor } from './core/ai-usage';
import { sessionExpiredInterceptor } from './core/auth';
import { TranslatedTitle } from './core/i18n';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptors([sessionExpiredInterceptor, aiUsageInterceptor])),
    { provide: TitleStrategy, useClass: TranslatedTitle },
  ],
};
