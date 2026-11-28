import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { OrganizationsApi, Plan } from '../core/api';
import { WINDOWS_DOWNLOAD } from '../core/downloads';
import { I18n, LanguagePicker, TranslatePipe } from '../core/i18n';
import { Icon, IconName } from '../shared/icon';
import { planFacts } from './organization-form';

/** The user guide (docs-site). */
const GUIDE_URL = 'https://ardiground-22u8.vercel.app';

interface Feature {
  icon: IconName;
  title: string;
  text: string;
}

const FEATURES: Feature[] = [
  {
    icon: 'shield',
    title: 'Would this damage my board?',
    text: 'Every project gets a safe-to-build verdict: which part is at risk, why, and what to change. A clear result says what it covers, and that it is not a guarantee.',
  },
  {
    icon: 'warn',
    title: 'Try a fault, break nothing',
    text: 'Short a pin to ground or to the supply and run the code. If it would have destroyed a real board, you see it here instead.',
  },
  {
    icon: 'chip',
    title: 'Industrial boards, checked',
    text: 'Design your own PCB from reviewed blocks, add parts from the library, check the supplies and currents, and test the code before you order a board.',
  },
  {
    icon: 'bulb',
    title: 'AI Project Creator',
    text: 'Describe what you want to build. Ardiground suggests the parts, the wiring and the first version of the code, and tells you what it assumed.',
  },
  {
    icon: 'circuit',
    title: 'Circuits checked against datasheets',
    text: 'Wire parts on a canvas. Pins, voltages and currents are checked against values taken from datasheets, so mistakes show up before anything gets hot.',
  },
  {
    icon: 'code',
    title: 'Code and compile',
    text: 'Write Arduino code in the browser, add libraries from the Arduino catalogue and compile for Uno, Nano, Mega and ESP32.',
  },
  {
    icon: 'play',
    title: 'Playground simulator',
    text: 'Run your sketch before you build it: LEDs, buttons, sensors, the serial monitor and colour TFT displays, on AVR boards and ESP32.',
  },
  {
    icon: 'cube',
    title: '3D enclosure',
    text: 'Model a case around your parts and export it as STL or 3MF for 3D printing.',
  },
  {
    icon: 'doc',
    title: 'Documentation, written for you',
    text: 'Every project gets a parts list, wiring table, warnings and your own notes, ready to download as Markdown.',
  },
  {
    icon: 'chip',
    title: 'Hardware Library',
    text: 'More than 12,000 parts to search and compare. Parts with verified pinouts can be wired straight away, and anyone can help verify the rest.',
  },
  {
    icon: 'download',
    title: 'Desktop app that works offline',
    text: 'Open .ardg project files from your computer, compile on your own machine and keep working without internet. Changes sync when you are back online.',
  },
  {
    icon: 'share',
    title: 'Share and export',
    text: 'Save a project as one file, publish it to the community, or export the circuit and code for Wokwi.',
  },
];

const STEPS = [
  { title: 'Describe it', text: 'A sentence or two about what it should do.' },
  { title: 'Check it', text: 'See what would damage a part, and why, before you build.' },
  { title: 'Run it', text: 'Run the code in the simulator and try faults on it.' },
  { title: 'Build it', text: 'Follow the wiring table, flash the board and print the case.' },
];

const BENEFITS = [
  { title: 'One place from idea to prototype', text: 'Parts, circuit, code, simulation, case and documentation stay together and in step, instead of spread over five tools.' },
  { title: 'Private and under control', text: 'Projects are private by default. A company can switch off public sharing and AI help for its members, and see who did what in an activity log.' },
  { title: 'Fewer burnt parts', text: 'Problems are caught while they are still lines on a screen, with the datasheet value that explains why.' },
  { title: 'Learn by building', text: 'Every suggestion comes with its reasons, so beginners learn what each part does, and classes can work through the same projects.' },
  { title: 'Your work stays yours', text: 'Projects are files you can keep, move and open again, online or on your own computer.' },
];

@Component({
  selector: 'app-landing',
  imports: [RouterLink, TranslatePipe, LanguagePicker, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="top">
      <a class="brand" routerLink="/" [attr.aria-label]="'Ardiground home' | t">
        <svg width="30" height="30" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M8.2 8.4 23.6 8l.3 15.7-15.8.2-.1-15.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
          <path d="M12 8V3.4M16.2 8V3M20.4 8V3.5M12 24v4.7M16.2 24v5M20.4 24v4.6M8 12H3.3M8 16.2H3M8 20.3H3.5M24 12h4.8M24 16.2h5M24 20.3h4.6"
            stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          <path d="M16 11.2c3-.1 5 2 4.9 4.8s-2.1 4.9-5 4.8-4.8-2-4.8-4.8 2-4.7 4.9-4.8Z" fill="var(--tangerine)" />
        </svg>
        <span class="word">{{ 'Ardiground' | t }}</span>
      </a>
      <nav class="links" [attr.aria-label]="'Sections' | t">
        <a href="#features">{{ 'Features' | t }}</a>
        <a href="#benefits">{{ 'Benefits' | t }}</a>
        <a href="#plans">{{ 'Plans' | t }}</a>
        <a href="#download">{{ 'Download' | t }}</a>
        <a [href]="guideUrl" target="_blank" rel="noopener">{{ 'Guide' | t }}</a>
      </nav>
      <a class="btn btn-primary" routerLink="/login" data-testid="landing-sign-in">{{ 'Sign in' | t }}</a>
    </header>

    <main>
      <section class="hero">
        <div class="hero-text">
          <p class="kicker hand">{{ 'Test it before you build it' | t }}</p>
          <h1>{{ 'From an idea to a working' | t }} <span class="scribble">{{ 'prototype' | t }}</span></h1>
          <p class="lead">
            {{ 'Test circuits and boards safely before touching real hardware. Ardiground checks every voltage and current, simulates your code and tells you what would damage a part, so a mistake costs a click, not a board.' | t }}
          </p>
          <div class="cta">
            <a class="btn btn-primary big" routerLink="/login" data-testid="landing-start">{{ 'Get started with GitHub' | t }}</a>
            <a class="btn big" href="#features">{{ 'See what it does' | t }}</a>
          </div>
          <p class="also small faint">
            <app-icon name="download" [size]="14" />
            <a href="#download">{{ 'Also on Windows: get the desktop app' | t }}</a>
          </p>
        </div>
        <ol class="flow" [attr.aria-label]="'How it works' | t">
          @for (step of steps; track step.title; let i = $index) {
            <li class="step">
              <span class="num hand">{{ i + 1 }}</span>
              <span class="step-title">{{ step.title | t }}</span>
              <span class="step-text">{{ step.text | t }}</span>
            </li>
          }
        </ol>
      </section>

      <section id="features" class="section">
        <h2>{{ 'Everything a project needs' | t }}</h2>
        <p class="sub muted">{{ 'Each part of the workspace knows about the others: change the circuit and the code, simulation and documentation follow.' | t }}</p>
        <div class="features">
          @for (feature of features; track feature.title) {
            <article class="feature panel">
              <span class="feature-icon"><app-icon [name]="feature.icon" [size]="22" /></span>
              <h3>{{ feature.title | t }}</h3>
              <p class="muted">{{ feature.text | t }}</p>
            </article>
          }
        </div>
      </section>

      <section id="download" class="section">
        <div class="download panel">
          <div class="download-text">
            <p class="kicker hand">{{ 'Ardiground for Windows' | t }}</p>
            <h2>{{ 'Your projects on your own computer' | t }}</h2>
            <ul>
              <li>{{ 'Double-click an .ardg file to open it, and save changes back to it' | t }}</li>
              <li>{{ 'Compile on your computer, for AVR boards and ESP32' | t }}</li>
              <li>{{ 'Keep working without internet: your changes sync when you are back online' | t }}</li>
              <li>{{ 'Installs for your user only, no administrator rights needed' | t }}</li>
            </ul>
          </div>
          <div class="download-get">
            <a class="btn btn-primary big" [href]="download.url" download data-testid="download-windows">
              <app-icon name="download" [size]="18" /> {{ 'Download for Windows' | t }}
            </a>
            <p class="small muted">{{ 'Version {version} · 64-bit installer · about {size} MB' | t: { version: download.version, size: download.sizeMb } }}</p>
            <p class="small faint">{{ 'Windows 10 or 11. You sign in with the same GitHub account as on the web.' | t }}</p>
            <p class="small faint note">{{ "The installer isn't signed yet, so Windows may warn that the publisher is unknown. Choose More info, then Run anyway." | t }}</p>
            <p class="small faint note">{{ 'The first build downloads the Arduino tools: about 100 MB for AVR boards, about 2 GB for ESP32.' | t }}</p>
          </div>
        </div>
      </section>

      <section id="benefits" class="section paper">
        <h2>{{ 'Why Ardiground' | t }}</h2>
        <div class="benefits">
          @for (benefit of benefits; track benefit.title) {
            <div class="benefit">
              <h3><span class="tick" aria-hidden="true">✓</span> {{ benefit.title | t }}</h3>
              <p>{{ benefit.text | t }}</p>
            </div>
          }
        </div>
      </section>

      <section id="plans" class="section">
        <h2>{{ 'Plans' | t }}</h2>
        <p class="sub muted">{{ 'Start on your own, or bring your team, class or company into one organization. Members join with an invite link.' | t }}</p>
        @if (plans().length) {
          <div class="plans" data-testid="landing-plans">
            @for (plan of plans(); track plan.code) {
              <article class="plan panel" [class.featured]="plan.code === 'team'" [attr.data-plan]="plan.code">
                <div class="plan-head">
                  <h3>{{ plan.name | t }}</h3>
                  @if (plan.kind === 'individual') { <span class="badge">{{ 'Personal' | t }}</span> }
                  @else if (plan.is_custom) { <span class="badge badge-accent">{{ 'Custom' | t }}</span> }
                  @else { <span class="badge">{{ 'Organization' | t }}</span> }
                </div>
                <p class="muted">{{ plan.description | t }}</p>
                <ul>
                  @if (plan.is_custom) {
                    <li>{{ 'Members and AI limits agreed with you' | t }}</li>
                  } @else {
                    @for (fact of facts(plan); track fact) { <li>{{ fact | t }}</li> }
                  }
                  <li>{{ 'Every feature of the workspace' | t }}</li>
                  @if (plan.kind === 'enterprise') { <li>{{ 'Shared organization with owners and admins' | t }}</li> }
                </ul>
                <a class="btn" [class.btn-primary]="plan.code === 'team'" routerLink="/login">
                  {{ (plan.kind === 'individual' ? 'Start on your own' : plan.is_custom ? 'Sign in to ask for it' : 'Start an organization') | t }}
                </a>
              </article>
            }
          </div>
        } @else if (plansFailed()) {
          <p class="muted">{{ 'The plans could not be loaded right now. Sign in to see them.' | t }}</p>
        }
      </section>

      <section class="section closing">
        <h2>{{ 'Ready to build something?' | t }}</h2>
        <a class="btn btn-primary big" routerLink="/login">{{ 'Get started with GitHub' | t }}</a>
      </section>
    </main>

    <footer class="foot">
      <span class="faint small">© Ardiground</span>
      <a class="small" [href]="guideUrl" target="_blank" rel="noopener">{{ 'User guide' | t }}</a>
      <app-language-picker />
    </footer>
  `,
  styles: `
    :host { display: block; min-height: 100vh; }
    .top {
      position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 24px;
      padding: 12px 32px; background: color-mix(in srgb, var(--surface) 86%, transparent); backdrop-filter: blur(10px); border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 9px; color: var(--text); }
    .brand:hover { text-decoration: none; }
    .word { font: 700 19px/1 var(--sans); letter-spacing: -0.02em; }
    .links { display: flex; gap: 20px; margin-left: auto; }
    .links a { color: var(--text-2); font-size: 14px; }
    .links a:hover { color: var(--text); }
    .big { min-height: 42px; padding: 0 20px; font-size: 14.5px; }

    .hero {
      display: grid; grid-template-columns: 1.15fr 1fr; gap: 48px; align-items: center;
      max-width: 1200px; margin: 0 auto; padding: 72px 32px 64px;
    }
    .kicker { margin: 0 0 14px; color: var(--accent-text); font: 500 12px/1.3 var(--mono); letter-spacing: 0.08em; text-transform: uppercase; }
    h1 { margin: 0; font-size: clamp(34px, 5vw, 56px); font-weight: 700; line-height: 1.06; letter-spacing: -0.035em; }
    .lead { margin: 20px 0 0; max-width: 56ch; color: var(--text-2); font-size: 17px; line-height: 1.6; }
    .cta { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 28px; }

    .flow {
      display: grid; gap: 16px; margin: 0; padding: 26px; list-style: none; border: 1px solid var(--border); border-radius: var(--radius-lg);
      background: radial-gradient(circle, color-mix(in srgb, var(--text) 9%, transparent) 1px, transparent 1.2px) 0 0 / 16px 16px, var(--surface);
      box-shadow: var(--shadow-lg);
    }
    .step { display: grid; grid-template-columns: 40px 1fr; column-gap: 12px; }
    .num {
      grid-row: span 2; display: grid; place-items: center; width: 36px; height: 36px;
      border-radius: var(--radius); background: var(--accent-dim); color: var(--accent-text); font: 650 15px var(--mono);
    }
    .step-title { font: 650 16px/1.3 var(--sans); }
    .step-text { color: var(--text-2); font-size: 14px; }

    .section { max-width: 1200px; margin: 0 auto; padding: 64px 32px; }
    h2 { margin: 0; font-size: clamp(26px, 3.4vw, 36px); }
    .sub { margin: 10px 0 0; max-width: 70ch; font-size: 15.5px; }
    .features { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 32px; }
    .feature { padding: 22px; }
    .feature-icon {
      display: inline-grid; place-items: center; width: 42px; height: 42px; margin-bottom: 12px;
      border-radius: var(--radius); background: var(--accent-dim); color: var(--tangerine);
    }
    .feature h3 { margin: 0 0 6px; font-size: 16.5px; }
    .feature p { margin: 0; font-size: 14px; line-height: 1.55; }

    .paper {
      max-width: none; background: var(--surface); color: var(--text); border-block: 1px solid var(--border);
      padding-inline: max(32px, calc((100% - 1136px) / 2));
    }
    .benefits { display: grid; grid-template-columns: repeat(2, 1fr); gap: 28px 48px; margin-top: 28px; }
    .benefit h3 { margin: 0 0 6px; font: 650 18px/1.3 var(--sans); }
    .benefit p { margin: 0; color: var(--text-2); font-size: 15px; line-height: 1.6; }
    .tick { color: var(--accent); }

    .plans { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; margin-top: 32px; }
    .plan { display: flex; flex-direction: column; gap: 10px; padding: 22px; }
    .plan.featured { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-dim), var(--shadow); }
    .plan-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .plan h3 { margin: 0; font: 700 20px/1.2 var(--sans); letter-spacing: -0.02em; }
    .plan p { margin: 0; font-size: 14px; }
    .plan ul { flex: 1; display: grid; align-content: start; gap: 7px; margin: 4px 0 8px; padding: 0; list-style: none; font-size: 14px; }
    .plan li { position: relative; padding-left: 20px; }
    .plan li::before { content: '✓'; position: absolute; left: 0; color: var(--accent); font-weight: 700; }

    .also { display: flex; align-items: center; gap: 6px; margin: 16px 0 0; }
    .also a { color: var(--text-2); }
    .download { display: grid; grid-template-columns: 1.3fr 1fr; gap: 40px; padding: 36px; border-color: var(--border-strong); }
    .download h2 { margin-bottom: 14px; }
    .download ul { display: grid; gap: 9px; margin: 0; padding: 0; list-style: none; font-size: 15px; }
    .download li { position: relative; padding-left: 22px; color: var(--text-2); }
    .download li::before { content: '✓'; position: absolute; left: 0; color: var(--accent); font-weight: 700; }
    .download-get { display: flex; flex-direction: column; justify-content: center; gap: 8px; }
    .download-get .btn { align-self: flex-start; }
    .download-get p { margin: 0; }
    .note { line-height: 1.5; }
    .closing { display: flex; flex-direction: column; align-items: center; gap: 20px; text-align: center; padding-bottom: 80px; }
    .foot {
      display: flex; align-items: center; gap: 20px; padding: 18px 32px;
      border-top: 1px solid var(--border);
    }
    .foot app-language-picker { margin-left: auto; }

    @media (max-width: 960px) {
      .hero { grid-template-columns: 1fr; padding-top: 48px; }
      .features { grid-template-columns: repeat(2, 1fr); }
    }
    @media (max-width: 640px) {
      .top { gap: 12px; padding: 10px 16px; }
      .links { display: none; }
      .top .btn { margin-left: auto; }
      .hero, .section { padding-inline: 16px; }
      .hero { padding-block: 36px 40px; gap: 32px; }
      .paper { padding-inline: 16px; }
      .section { padding-block: 44px; }
      .features, .benefits, .download { grid-template-columns: 1fr; }
      .download { padding: 22px; gap: 24px; }
      .foot { flex-wrap: wrap; padding: 16px; }
    }
  `,
})
export class LandingPage {
  protected readonly features = FEATURES;
  protected readonly steps = STEPS;
  protected readonly benefits = BENEFITS;
  protected readonly guideUrl = GUIDE_URL;
  protected readonly download = WINDOWS_DOWNLOAD;
  protected readonly plans = signal<Plan[]>([]);
  protected readonly plansFailed = signal(false);
  private readonly i18n = inject(I18n);

  constructor() {
    inject(OrganizationsApi).plans().subscribe({
      next: (plans) => this.plans.set(plans),
      error: () => this.plansFailed.set(true),
    });
  }

  protected facts(plan: Plan): string[] {
    return planFacts(plan, this.i18n.locale());
  }
}
