import { SkeletonLines } from '../shared/loading';
import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiErrorMessage, CompatibleItem, ComponentDetail, HardwareApi, ProjectExample, ProjectsApi } from '../core/api';
import { AddToProject } from '../features/hardware/add-to-project';
import { CompareTray } from '../features/hardware/compare-tray';
import { HardwareModelViewer } from '../features/hardware/hardware-model-viewer';
import { HardwareImage } from '../shared/hardware-image';
import { VerificationBadge } from '../shared/verification-badge';
import { LocalDatePipe, TranslatePipe } from '../core/i18n';

type Spec = ComponentDetail['specifications'][number];

const SECTIONS = [
  ['overview', 'Overview'],
  ['model', '3D model'],
  ['specifications', 'Specifications'],
  ['pinout', 'Pinout'],
  ['dimensions', 'Dimensions'],
  ['electrical', 'Electrical'],
  ['interfaces', 'Interfaces'],
  ['software', 'Software'],
  ['documentation', 'Documentation'],
  ['cad', 'CAD assets'],
  ['simulation', 'Simulation'],
  ['compatible', 'Compatible components'],
  ['examples', 'Example projects'],
] as const;

const ELECTRICAL_UNITS = new Set(['V', 'mV', 'A', 'mA', 'uA', 'µA', 'W', 'mW']);
const ELECTRICAL_WORDS = /volt|current|power|consumption/i;
const PHYSICAL_WORDS = /dimension|weight|length|width|height|depth|size/i;
const ASSET_LABELS: Record<ComponentDetail['asset_status'], string> = {
  official: "Official manufacturer CAD files (linked below; they aren't shown in the 3D view yet)",
  verified_recreated: 'Recreated from a footprint whose outline matches the published size',
  approximate: "Approximate: the footprint outline doesn't confirm the published size",
  not_available: 'Not available',
};
const DOC_KINDS = new Set(['documentation', 'datasheet', 'pinout', 'schematic', 'product_page']);

function isElectrical(spec: Spec): boolean {
  return ELECTRICAL_UNITS.has(spec.unit ?? '') || ELECTRICAL_WORDS.test(spec.label);
}

function isPhysical(spec: Spec): boolean {
  return spec.unit === 'mm' || spec.unit === 'g' || PHYSICAL_WORDS.test(spec.label);
}

@Component({
  selector: 'app-hardware-detail',
  imports: [RouterLink, VerificationBadge, HardwareImage, AddToProject, HardwareModelViewer, TranslatePipe, LocalDatePipe, SkeletonLines],
  template: `
    <div class="page">
      <p class="crumb"><a routerLink="/hardware">{{ 'Hardware Library' | t }}</a></p>
      @if (error(); as message) {
        <p class="banner banner-error" role="alert">{{ message | t }}</p>
      }
      @if (!item() && !error()) {
        <div class="sk-detail" aria-busy="true">
          <span class="visually-hidden" role="status">{{ 'Loading…' | t }}</span>
          <span class="skeleton sk-title"></span>
          <span class="skeleton sk-sub"></span>
          <div class="sk-body">
            <span class="skeleton sk-picture"></span>
            <div class="panel sk-facts"><app-skeleton-lines [lines]="8" /></div>
          </div>
        </div>
      }
      @if (item(); as c) {
        <header class="page-head">
          <div>
            <h1>{{ c.name | t }}</h1>
            <p>{{ c.description | t }}</p>
          </div>
          <app-verification-badge [status]="c.verification_status" />
        </header>

        @if (c.verification_notes) {
          <div class="banner banner-warn notes"><strong>{{ 'Before you rely on this:' | t }}</strong> {{ c.verification_notes | t }}
            @if (hasImported()) { <span class="later">{{ 'This note predates the manufacturer data imported below, which may fill some of these gaps.' | t }}</span> }</div>
        }

        <div class="layout">
          <nav class="jump" [attr.aria-label]="'On this page' | t">
            @for (s of sections(); track s[0]) {
              <button type="button" (click)="jump(s[0])">{{ s[1] | t }}</button>
            }
          </nav>

          <div class="sections">
            <section class="panel" id="overview">
              <div class="panel-title"><h2>{{ 'Overview' | t }}</h2></div>
              <div class="panel-body two">
                <app-hardware-image [item]="c" />
                <div>
                  <dl>
                    <dt>{{ 'Maker' | t }}</dt><dd>{{ c.manufacturer ?? ('Generic part' | t) }}</dd>
                    <dt>{{ 'Model' | t }}</dt><dd class="mono">{{ c.model | t }}</dd>
                    <dt>{{ 'Category' | t }}</dt><dd class="mono">{{ c.category | t }}</dd>
                    @if (c.family) { <dt>{{ 'Family' | t }}</dt><dd>{{ c.family | t }}</dd> }
                    @if (c.architecture) { <dt>{{ 'Architecture' | t }}</dt><dd class="mono">{{ c.architecture | t }}</dd> }
                    @if (c.revision) { <dt>{{ 'Revision' | t }}</dt><dd class="mono">{{ c.revision | t }}</dd> }
                    @if (c.sku) { <dt>{{ 'SKU' | t }}</dt><dd class="mono">{{ c.sku | t }}</dd> }
                    @if (c.product_status !== 'unknown') { <dt>{{ 'Status' | t }}</dt><dd>{{ c.product_status | t }}</dd> }
                  </dl>
                </div>
              </div>
              <div class="panel-body support">
                <h3 class="label">{{ 'In Ardiground' | t }}</h3>
                <ul>
                  <li [class.yes]="c.engineering_ready">
                    {{ 'Circuit editor:' | t }} {{ c.engineering_ready ? ('can be wired' | t) : ('not yet, no verified pinout' | t) }}
                  </li>
                  <li [class.yes]="c.engineering_ready && c.buildable">
                    {{ 'Firmware generation:' | t }} {{ c.engineering_ready && c.buildable ? 'supported' : ('not yet' | t) }}
                  </li>
                  <li [class.yes]="hasSize()">
                    {{ '3D enclosure fit:' | t }} {{ hasSize() ? ('uses the recorded size' | t) : ('no verified size' | t) }}
                  </li>
                </ul>
                <div class="actions">
                  <button type="button" class="btn btn-primary" [disabled]="!c.engineering_ready" (click)="adding.set(true)">{{ 'Add to project' | t }}</button>
                  <button type="button" class="btn" [attr.aria-pressed]="tray.has(c.slug)" [disabled]="tray.full() && !tray.has(c.slug)"
                    (click)="tray.toggle({ slug: c.slug, name: c.name })">{{ tray.has(c.slug) ? ('In comparison' | t) : ('Add to comparison' | t) }}</button>
                  @if (c.datasheet_url; as url) {
                    <a class="btn" [href]="url" target="_blank" rel="noopener noreferrer">{{ 'View datasheet' | t }}</a>
                  }
                  <a class="btn" routerLink="/hardware/contribute" [queryParams]="{ product: c.slug }">{{ 'Suggest a correction' | t }}</a>
                </div>
              </div>
            </section>

            @if (c.model_url; as url) {
              <section class="panel" id="model">
                <div class="panel-title"><h2>{{ '3D model' | t }}</h2></div>
                <div class="panel-body">
                  <app-hardware-model-viewer [url]="url" [name]="c.name" />
                  <p class="small faint viewer-note">{{ 'Drag to turn. Sizes come from the sources listed under Documentation; anything they don\\'t state is estimated.' | t }}</p>
                </div>
              </section>
            }

            <section class="panel" id="specifications">
              <div class="panel-title"><h2>{{ 'Specifications' | t }}</h2></div>
              @if (general().length) {
                <table class="specs"><tbody>
                  @for (spec of general(); track spec.key) {
                    <tr>
                      <th scope="row">{{ spec.label | t }}</th>
                      <td class="mono">{{ spec.value | t }}</td>
                      <td class="cite"><a class="mono" [attr.href]="sourceUrl(spec.source_key) || null" target="_blank" rel="noopener noreferrer" [title]="(sourceTitle(spec.source_key)) | t">[{{ spec.source_key | t }}]</a></td>
                    </tr>
                  }
                </tbody></table>
              } @else { <p class="panel-body muted">{{ 'No general specifications are held for this product.' | t }}</p> }
            </section>

            <section class="panel" id="pinout">
              <div class="panel-title"><h2>{{ 'Pinout' | t }}</h2></div>
              @if (c.pins.length) {
                <div class="scroll" tabindex="0" role="region" [attr.aria-label]="'Pin table' | t">
                  <table class="pins">
                    <thead><tr><th>{{ 'Pin' | t }}</th><th>{{ 'Function' | t }}</th><th>{{ 'Type' | t }}</th><th>{{ 'GPIO' | t }}</th><th>{{ 'Direction' | t }}</th><th>{{ 'ADC' | t }}</th><th>{{ 'PWM' | t }}</th><th>{{ 'Interrupt' | t }}</th><th>{{ 'Restrictions' | t }}</th></tr></thead>
                    <tbody>
                      @for (pin of c.pins; track pin.name) {
                        <tr>
                          <td class="mono">{{ pin.name | t }}</td>
                          <td>{{ pin.function | t }}</td>
                          <td class="mono">{{ pin.kind ?? '—' | t }}</td>
                          <td class="mono">{{ pin.gpio ?? '—' | t }}</td>
                          <td>{{ pin.direction ?? '—' | t }}</td>
                          <td>{{ yesNo(pin.adc) | t }}</td>
                          <td>{{ yesNo(pin.pwm) | t }}</td>
                          <td>{{ yesNo(pin.interrupt) | t }}</td>
                          <td>{{ pin.restrictions ?? '—' | t }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
                <p class="panel-body faint small">{{ 'A dash means the source doesn\\'t say.' | t }}</p>
              } @else {
                <p class="panel-body muted">
                  {{ 'No verified pinout is held for this product, so it can\\'t be wired in Ardiground yet.' | t }}
                  @if (assets('pinout')[0]; as pdf) {
                    {{ 'The manufacturer\\'s' | t }} <a [href]="pdf.url" target="_blank" rel="noopener noreferrer">{{ 'pinout document' | t }}</a> {{ 'is available.' | t }}
                  }
                </p>
              }
            </section>

            <section class="panel" id="dimensions">
              <div class="panel-title"><h2>{{ 'Dimensions' | t }}</h2></div>
              <div class="panel-body">
                <dl><dt>{{ 'Size (L × W × H)' | t }}</dt><dd class="mono">{{ dimensions() | t }}</dd></dl>
              </div>
              @if (physical().length) {
                <table class="specs"><tbody>
                  @for (spec of physical(); track spec.key) {
                    <tr><th scope="row">{{ spec.label | t }}</th><td class="mono">{{ spec.value | t }}</td>
                      <td class="cite"><a class="mono" [attr.href]="sourceUrl(spec.source_key) || null" target="_blank" rel="noopener noreferrer" [title]="(sourceTitle(spec.source_key)) | t">[{{ spec.source_key | t }}]</a></td></tr>
                  }
                </tbody></table>
              }
            </section>

            <section class="panel" id="electrical">
              <div class="panel-title"><h2>{{ 'Electrical' | t }}</h2></div>
              @if (electrical().length) {
                <table class="specs"><tbody>
                  @for (spec of electrical(); track spec.key) {
                    <tr><th scope="row">{{ spec.label | t }}</th><td class="mono">{{ spec.value | t }}</td>
                      <td class="cite"><a class="mono" [attr.href]="sourceUrl(spec.source_key) || null" target="_blank" rel="noopener noreferrer" [title]="(sourceTitle(spec.source_key)) | t">[{{ spec.source_key | t }}]</a></td></tr>
                  }
                </tbody></table>
              } @else { <p class="panel-body muted">{{ 'No electrical limits are held for this product.' | t }}</p> }
            </section>

            <section class="panel" id="interfaces">
              <div class="panel-title"><h2>{{ 'Interfaces' | t }}</h2></div>
              <div class="panel-body">
                @if (c.interfaces_text) {
                  <p class="tags mono">@for (i of interfaceList(); track i) { <span class="badge">{{ i | t }}</span> }</p>
                } @else { <p class="muted">{{ 'No interfaces are recorded.' | t }}</p> }
              </div>
            </section>

            <section class="panel" id="software">
              <div class="panel-title"><h2>{{ 'Software' | t }}</h2></div>
              <div class="panel-body">
                @if (c.software.length) {
                  <ul class="plain">
                    @for (s of c.software; track s.kind + s.name) {
                      <li><span class="faint">{{ s.kind | t }}</span>&ngsp;<span class="mono">{{ s.name | t }}</span>@if (s.version) { &ngsp;<span class="faint">{{ s.version | t }}</span> }</li>
                    }
                  </ul>
                } @else { <p class="muted">{{ 'No toolchain or framework support is recorded.' | t }}</p> }
              </div>
            </section>

            <section class="panel" id="documentation">
              <div class="panel-title"><h2>{{ 'Documentation' | t }}</h2></div>
              <div class="panel-body sources">
                @for (a of documents(); track a.url) {
                  <p><span class="faint">{{ a.kind | t }}</span>&ngsp;
                    <a [href]="a.url" target="_blank" rel="noopener noreferrer">{{ a.title | t }}</a>
                    @if (a.license) { <span class="faint small"> · {{ a.license | t }}</span> }</p>
                }
                <h3 class="label">{{ 'Sources' | t }}</h3>
                @for (source of c.sources; track source.key) {
                  <p><span class="mono faint">[{{ source.key | t }}]</span>&ngsp;
                    <a [attr.href]="source.url || null" target="_blank" rel="noopener noreferrer">{{ source.title | t }}</a>
                    @if (source.license) { <span class="faint small"> · {{ source.license | t }}</span> }
                    @if (source.retrieved_on) { <span class="faint small"> {{ '· retrieved' | t }} {{ source.retrieved_on | localDate: 'MMM d, y' }}</span> }</p>
                }
                <p class="faint small">
                  {{ 'Last verified' | t }} {{ c.last_verified_on | localDate: 'MMM d, y' }}@if (c.contributor) { {{ 'by' | t }} <span class="mono">{{ c.contributor | t }}</span> }
                </p>
              </div>
            </section>

            <section class="panel" id="cad">
              <div class="panel-title"><h2>{{ 'CAD assets' | t }}</h2></div>
              <div class="panel-body sources">
                <p data-testid="asset-status"><strong>{{ '3D asset:' | t }}</strong> {{ assetLabel() | t }}</p>
                @if (c.mechanical; as m) {
                  <p class="small muted">{{ 'Board geometry on record:' | t }} {{ m['length_mm'] | t }} × {{ m['width_mm'] | t }} {{ 'mm,' | t }} {{ holeCount() | t }} {{ 'mounting holes,' | t }} {{ padCount() | t }} {{ 'pads.' | t }}
                    <a [href]="m['source_url']" target="_blank" rel="noopener noreferrer">{{ m['source_title'] | t }}</a> · {{ m['license'] | t }}</p>
                }
                @for (a of assets('cad'); track a.url) {
                  <p><a [href]="a.url" target="_blank" rel="noopener noreferrer">{{ a.title | t }}</a>
                    @if (a.license) { <span class="faint small"> · {{ a.license | t }}</span> }</p>
                } @empty { <p class="muted">{{ 'No CAD files are linked for this product.' | t }}</p> }
              </div>
            </section>

            <section class="panel" id="simulation">
              <div class="panel-title"><h2>{{ 'Simulation' | t }}</h2></div>
              <p class="panel-body">{{ simulation() | t }}</p>
            </section>

            <section class="panel" id="compatible">
              <div class="panel-title"><h2>{{ 'Compatible components' | t }}</h2></div>
              <div class="panel-body">
                @if (!c.engineering_ready) {
                  <p class="muted">{{ 'Compatibility can\\'t be worked out without a verified pinout.' | t }}</p>
                } @else {
                  <ul class="plain">
                    @for (other of compatible(); track other.slug) {
                      <li><a [routerLink]="['/hardware', other.slug]" (click)="openOther(other.slug)">{{ other.name | t }}</a>
                        <span class="faint small"> {{ other.category | t }}{{ other.status === 'warning' ? (' · check the warnings' | t) : '' }}</span></li>
                    } @empty { <li class="muted">{{ 'Nothing in the wireable catalogue passes the checks yet.' | t }}</li> }
                  </ul>
                }
              </div>
            </section>

            <section class="panel" id="examples">
              <div class="panel-title"><h2>{{ 'Example projects' | t }}</h2></div>
              <div class="panel-body">
                <ul class="plain">
                  @for (e of examples(); track e.id) {
                    <li><a routerLink="/templates">{{ e.title | t }}</a> <span class="faint small">{{ e.blurb | t }}</span></li>
                  } @empty { <li class="muted">{{ 'No example projects use this product yet.' | t }}</li> }
                </ul>
              </div>
            </section>
          </div>
        </div>

        @if (adding()) {
          <app-add-to-project [item]="c" (closed)="adding.set(false)" />
        }
      }
    </div>
  `,
  styles: `
    .sk-detail { display: flex; flex-direction: column; gap: 10px; }
    .sk-title { display: block; width: min(420px, 80%); height: 30px; }
    .sk-sub { display: block; width: min(260px, 60%); height: 14px; margin-bottom: 14px; }
    .sk-body { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 18px; }
    .sk-picture { display: block; height: 300px; border-radius: var(--radius-lg); }
    .sk-facts { padding: 18px; }
    @media (max-width: 860px) { .sk-body { grid-template-columns: 1fr; } }
    .crumb { margin-bottom: 10px; font-size: 13px; }
    .notes { margin-bottom: 18px; color: var(--text-2); }
    .notes strong { color: var(--text); font-weight: 600; }
    .later { display: block; margin-top: 4px; }
    .layout { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 18px; align-items: start; }
    .jump { position: sticky; top: 12px; display: flex; flex-direction: column; }
    .jump button {
      padding: 5px 8px; border: 0; border-radius: var(--radius); background: none; color: var(--text-2);
      font: 13px var(--sans); text-align: left; cursor: pointer;
    }
    .jump button:hover { background: var(--surface-2); color: var(--text); }
    .sections { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
    section { scroll-margin-top: 12px; }
    .two { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 18px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 8px 16px; border-bottom: 1px solid var(--border); font-size: 13px; vertical-align: top; }
    tr:last-child th, tr:last-child td { border-bottom: 0; }
    .specs th { width: 42%; color: var(--text-2); font-weight: 400; text-align: left; }
    .pins th { color: var(--text-3); font-size: 12px; font-weight: 500; text-align: left; white-space: nowrap; }
    .pins td { padding: 6px 16px; }
    .scroll { overflow-x: auto; }
    .cite { width: 1%; text-align: right; white-space: nowrap; }
    .cite a { font-size: 11px; }
    dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 7px 14px; margin: 0; font-size: 13px; }
    dt { color: var(--text-2); }
    dd { margin: 0; text-align: right; overflow-wrap: anywhere; }
    .support { border-top: 1px solid var(--border); }
    .support ul { margin: 6px 0 12px; padding: 0; color: var(--text-3); font-size: 13px; list-style: none; }
    .support .yes { color: var(--text); }
    .actions { display: flex; flex-wrap: wrap; gap: 6px; }
    .tags { display: flex; flex-wrap: wrap; gap: 5px; margin: 0; }
    .plain { display: flex; flex-direction: column; gap: 5px; margin: 0; padding: 0; font-size: 13px; list-style: none; }
    .sources { display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
    .sources p { margin: 0; overflow-wrap: anywhere; }
    .sources h3 { margin: 8px 0 0; }
    .small { font-size: 12px; }
    .viewer-note { margin: 8px 0 0; }
    @media (max-width: 860px) {
      .layout { grid-template-columns: minmax(0, 1fr); }
      .jump { position: static; flex-direction: row; flex-wrap: wrap; }
      .two { grid-template-columns: minmax(0, 1fr); }
    }
  `,
})
export class HardwareDetailPage implements OnInit {
  private readonly hardware = inject(HardwareApi);
  private readonly projects = inject(ProjectsApi);

  protected readonly tray = inject(CompareTray);
  protected readonly sections = computed(() => SECTIONS.filter(([id]) => id !== 'model' || this.item()?.model_url));

  /** Bound from the :slug route parameter. */
  readonly slug = input.required<string>();

  protected readonly item = signal<ComponentDetail | null>(null);
  protected readonly compatible = signal<CompatibleItem[]>([]);
  protected readonly examples = signal<ProjectExample[]>([]);
  protected readonly error = signal<string | null>(null);
  protected readonly adding = signal(false);

  protected readonly electrical = computed(() => (this.item()?.specifications ?? []).filter(isElectrical));
  protected readonly physical = computed(() =>
    (this.item()?.specifications ?? []).filter((s) => !isElectrical(s) && isPhysical(s)),
  );
  protected readonly general = computed(() =>
    (this.item()?.specifications ?? []).filter((s) => !isElectrical(s) && !isPhysical(s)),
  );
  protected readonly interfaceList = computed(() => (this.item()?.interfaces_text ?? '').split(' ').filter(Boolean));
  protected readonly documents = computed(() => (this.item()?.assets ?? []).filter((a) => DOC_KINDS.has(a.kind)));
  protected readonly hasImported = computed(() =>
    (this.item()?.sources ?? []).some((s) => s.key.startsWith('import-')),
  );
  protected readonly hasSize = computed(() => {
    const c = this.item();
    return c?.length_mm != null && c.width_mm != null;
  });
  protected readonly dimensions = computed(() => {
    const c = this.item();
    const parts = [c?.length_mm, c?.width_mm, c?.height_mm].filter((d) => d != null);
    return parts.length ? `${parts.map(Number).join(' × ')} mm` : 'Not recorded';
  });
  protected readonly assetLabel = computed(() => {
    const item = this.item();
    // A model Ardiground built (shown above) isn't a CAD file, but it is a 3D asset.
    if (item?.model_url && (item.asset_status ?? 'not_available') === 'not_available') return 'A 3D model is shown above';
    return ASSET_LABELS[item?.asset_status ?? 'not_available'];
  });
  protected readonly holeCount = computed(() => ((this.item()?.mechanical?.['holes'] as unknown[] | undefined) ?? []).length);
  protected readonly padCount = computed(() => ((this.item()?.mechanical?.['pads'] as unknown[] | undefined) ?? []).length);
  protected readonly simulation = computed(() => {
    switch (this.item()?.simulation_support) {
      case 'supported':
        return 'Supported in the browser simulator.';
      case 'unsupported':
        return 'Not supported by the simulator.';
      default:
        return 'Not evaluated yet';
    }
  });

  ngOnInit(): void {
    this.fetch(this.slug());
  }

  protected openOther(slug: string): void {
    // The route reuses this component, so a link to another product has to reload it here.
    this.fetch(slug);
    window.scrollTo?.({ top: 0 });
  }

  protected jump(id: string): void {
    document.getElementById(id)?.scrollIntoView();
  }

  protected yesNo(value: boolean | null): string {
    return value === null ? '—' : value ? 'Yes' : 'No';
  }

  protected assets(kind: string): ComponentDetail['assets'] {
    return (this.item()?.assets ?? []).filter((a) => a.kind === kind);
  }

  protected sourceUrl(key: string): string {
    return this.item()?.sources.find((s) => s.key === key)?.url ?? '#';
  }

  protected sourceTitle(key: string): string {
    return this.item()?.sources.find((s) => s.key === key)?.title ?? '';
  }

  private fetch(slug: string): void {
    this.hardware.get(slug).subscribe({
      next: (item) => {
        this.error.set(null);
        this.item.set(item);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
    this.hardware.compatible(slug).subscribe({ next: (list) => this.compatible.set(list) });
    this.projects.examples(slug).subscribe({ next: (list) => this.examples.set(list) });
  }
}
