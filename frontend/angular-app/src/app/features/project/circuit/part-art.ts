import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { sketchRect, UnitPin } from './circuit-model';

/**
 * Illustrates one part inside an SVG. It draws only what the footprint data describes: pin
 * positions, names and size come in as inputs, so no wiring logic lives here.
 */
import { COLON_X, DIGIT_X, DIGIT_Y, SEGMENT_PATHS } from './seven-segment';

@Component({
  selector: 'g[appPartArt]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg:g [attr.data-art]="art()">
      @switch (art()) {
        @case ('esp32') {
          <rect [attr.width]="width()" [attr.height]="height()" rx="6" class="pcb-black" />
          <rect x="30" y="4" [attr.width]="width() - 60" height="72" rx="2" class="module" />
          <rect x="36" y="9" [attr.width]="width() - 72" height="62" rx="2" class="can" />
          <text class="silk big" [attr.x]="width() / 2" y="38">ESP32</text>
          <text class="silk tiny" [attr.x]="width() / 2" y="52">WROOM-32E</text>
          <path class="antenna" d="M44 80h66v5H52v5h58" />
          <rect [attr.x]="width() / 2 - 15" [attr.y]="height() - 20" width="30" height="20" rx="2" class="usb" />
          <rect [attr.x]="width() / 2 - 22" [attr.y]="height() / 2" width="44" height="30" rx="2" class="ic" />
          <rect x="24" [attr.y]="height() - 22" width="14" height="10" class="smd" />
          <rect [attr.x]="width() - 38" [attr.y]="height() - 22" width="14" height="10" class="smd" />
        }
        @case ('nodemcu') {
          <!-- NodeMCU V3: upright, USB at the top, the ESP-12E module and its antenna at the bottom. -->
          <rect [attr.width]="width()" [attr.height]="height()" rx="6" class="pcb-black" />
          <rect [attr.x]="width() / 2 - 15" y="-4" width="30" height="20" rx="2" class="usb" />
          <rect [attr.x]="width() / 2 - 22" y="48" width="44" height="24" rx="2" class="ic" />
          <text class="silk" [attr.x]="width() / 2" y="92">LoLin</text>
          <rect x="30" [attr.y]="height() - 100" [attr.width]="width() - 60" height="94" rx="2" class="module" />
          <rect x="36" [attr.y]="height() - 94" [attr.width]="width() - 72" height="58" rx="2" class="can" />
          <text class="silk big" [attr.x]="width() / 2" [attr.y]="height() - 66">ESP8266</text>
          <text class="silk tiny" [attr.x]="width() / 2" [attr.y]="height() - 52">ESP-12E</text>
          <path class="antenna" [attr.d]="'M44 ' + (height() - 22) + 'h' + (width() - 88) + 'v5H52v5h' + (width() - 96)" />
        }
        @case ('uno') {
          <rect [attr.width]="width()" [attr.height]="height()" rx="10" class="pcb-teal" />
          <rect x="-8" y="52" width="52" height="56" rx="3" class="usb" />
          <rect x="-6" [attr.y]="height() - 76" width="46" height="46" rx="4" class="jack" />
          <rect [attr.x]="width() / 2 - 40" [attr.y]="height() / 2 + 34" width="150" height="30" rx="2" class="ic" />
          <text class="silk huge" [attr.x]="width() / 2 + 30" [attr.y]="height() / 2 - 8">UNO</text>
        }
        @case ('mega') {
          <rect [attr.width]="width()" [attr.height]="height()" rx="10" class="pcb-teal" />
          <rect x="-8" y="52" width="52" height="56" rx="3" class="usb" />
          <rect x="-6" [attr.y]="height() - 76" width="46" height="46" rx="4" class="jack" />
          <rect [attr.x]="width() / 2 - 30" [attr.y]="height() / 2 - 26" width="66" height="66" rx="2" class="ic" />
          <text class="silk huge" x="170" [attr.y]="height() / 2 + 10">MEGA 2560</text>
        }
        @case ('nano') {
          <rect [attr.width]="width()" [attr.height]="height()" rx="4" class="pcb-blue" />
          <rect [attr.x]="width() / 2 - 14" y="-4" width="28" height="22" rx="2" class="usb" />
          <rect [attr.x]="width() / 2 - 16" [attr.y]="height() / 2 - 16" width="32" height="32" rx="2" class="ic" />
          <text class="silk" [attr.x]="width() / 2" y="44">NANO</text>
        }
        @case ('pico') {
          <rect [attr.width]="width()" [attr.height]="height()" rx="4" class="pcb-green" />
          <rect [attr.x]="width() / 2 - 15" y="-4" width="30" height="20" rx="2" class="usb" />
          <rect [attr.x]="width() / 2 - 20" [attr.y]="height() / 2 - 20" width="40" height="40" rx="2" class="ic" />
          <text class="silk" [attr.x]="width() / 2" y="46">Pico</text>
        }
        @case ('tm1637') {
          <rect [attr.width]="width()" [attr.height]="height()" rx="6" class="pcb-blue" />
          <rect x="18" y="14" [attr.width]="width() - 36" height="84" rx="3" class="seven-window" />
          @for (x of digitX; track x) {
            <g [attr.transform]="'translate(' + x + ' ' + digitY + ')'">
              @for (d of segmentPaths; track d) { <path [attr.d]="d" class="seven-off" /> }
            </g>
          }
          <circle [attr.cx]="colonX" [attr.cy]="digitY + 18" r="3.5" class="seven-off" /><circle [attr.cx]="colonX" [attr.cy]="digitY + 44" r="3.5" class="seven-off" />
        }
        @case ('oled') {
          <rect [attr.width]="width()" [attr.height]="height()" rx="7" class="pcb-blue" />
          <rect x="12" y="30" [attr.width]="width() - 24" [attr.height]="height() - 44" rx="3" class="glass" />
          <rect x="20" y="38" [attr.width]="width() - 40" [attr.height]="height() - 66" class="screen" />
          <circle cx="11" cy="11" r="4.5" class="hole" /><circle [attr.cx]="width() - 11" cy="11" r="4.5" class="hole" />
        }
        @case ('tft') {
          <rect [attr.width]="width()" [attr.height]="height()" rx="7" class="pcb-blue" />
          <rect x="20" y="34" [attr.width]="width() - 40" [attr.height]="height() - 48" rx="3" class="glass" />
          <rect x="34" y="42" [attr.width]="width() - 68" [attr.height]="height() - 64" class="screen" />
        }
        @case ('sonar') {
          <rect [attr.width]="width()" [attr.height]="height()" rx="6" class="pcb-blue" />
          @for (cx of [58, width() - 58]; track cx) {
            <circle [attr.cx]="cx" cy="46" r="36" class="metal" /><circle [attr.cx]="cx" cy="46" r="27" class="mesh" />
          }
          <rect [attr.x]="width() / 2 - 11" y="30" width="22" height="30" rx="2" class="ic" />
        }
        @case ('button') {
          <rect x="11" y="11" width="58" height="58" rx="4" class="metal" />
          <circle cx="40" cy="40" r="20" class="cap" /><circle cx="40" cy="40" r="13" class="cap-top" />
          <circle cx="18" cy="18" r="3" class="ic" /><circle cx="62" cy="18" r="3" class="ic" /><circle cx="18" cy="62" r="3" class="ic" /><circle cx="62" cy="62" r="3" class="ic" />
        }
        @case ('buzzer') {
          <circle cx="46" cy="44" r="42" class="buzzer-body" /><circle cx="46" cy="44" r="27" class="buzzer-ring" /><circle cx="46" cy="44" r="6" class="brass" />
        }
        @case ('resistor') {
          <rect x="22" y="8" width="66" height="20" rx="9" class="resistor-body" />
          <rect x="36" y="8" width="5" height="20" class="band b1" /><rect x="47" y="8" width="5" height="20" class="band b2" /><rect x="58" y="8" width="5" height="20" class="band b3" /><rect x="74" y="8" width="4" height="20" class="band b4" />
        }
        @case ('led') {
          <path d="M8 42v-14a20 20 0 0 1 40 0v14Z" class="led-dome" /><rect x="4" y="42" width="48" height="8" rx="2" class="led-rim" />
        }
        @case ('dht') {
          <rect x="4" y="4" [attr.width]="width() - 8" [attr.height]="height() - 24" rx="4" class="dht" />
          @for (row of [18, 34, 50, 66, 82]; track row) {
            @for (col of [20, 34, 48, 62]; track col) { <rect [attr.x]="col" [attr.y]="row" width="8" height="10" rx="1" class="slot" /> }
          }
        }
        @case ('sym') {
          <path [attr.d]="outline()" class="sym" />
          <text class="sym-title" [attr.x]="width() / 2" y="26">{{ title() }}</text>
          @switch (symbol()) {
            @case ('input') { <path class="sym-line" [attr.d]="switchPath()" /> }
            @case ('actuator') { <path class="sym-line" [attr.d]="speakerPath()" /> }
          }
        }
        @default {
          <rect [attr.width]="width()" [attr.height]="height()" rx="6" class="pcb-blue" />
          <rect x="44" y="18" width="62" height="22" rx="2" class="ic" />
        }
      }

      @for (pin of pins(); track $index) {
        @if (art() !== 'sym') {
          <circle [attr.cx]="pin.x" [attr.cy]="pin.y" r="4.2" class="pad" />
          <circle [attr.cx]="pin.x" [attr.cy]="pin.y" r="2" class="pad-hole" />
        }
        @if (showLabel(pin)) {
          @if (pin.side === 'top' || pin.side === 'bottom') {
            <text [class]="art() === 'sym' ? 'pin-name dark' : 'pin-name'" [attr.text-anchor]="pin.side === 'top' ? 'end' : 'start'"
              [attr.transform]="'translate(' + (pin.x + 3) + ' ' + (pin.y + (pin.side === 'top' ? 9 : -9)) + ') rotate(-90)'">{{ pin.name }}</text>
          } @else {
            <text [class]="art() === 'sym' ? 'pin-name dark' : 'pin-name'" [attr.text-anchor]="pin.side === 'left' ? 'start' : 'end'"
              [attr.x]="pin.x + (pin.side === 'left' ? 9 : -9)" [attr.y]="pin.y + 3.5">{{ pin.name }}</text>
          }
        }
      }
    </svg:g>
  `,
  styles: `
    text { user-select: none; }
    .pcb-black { fill: #1a1d1f; stroke: #000; }
    .pcb-blue { fill: #1461a3; stroke: #0b3a62; }
    .pcb-teal { fill: #0d7c86; stroke: #075158; }
    .pcb-green { fill: #1d7a4c; stroke: #0f4f30; }
    .module { fill: #23272a; stroke: #000; }
    .can { fill: #c6ccd1; stroke: #7f878d; }
    .antenna { fill: none; stroke: #d9a84e; stroke-width: 2; }
    .usb { fill: #c9cfd4; stroke: #6f777d; }
    .jack { fill: #1b1d20; stroke: #000; }
    .ic { fill: #17191b; stroke: #000; }
    .smd { fill: #d8d2bd; }
    .glass { fill: #0c0f12; }
    .screen { fill: #05131f; stroke: #1e3a50; }
    .hole { fill: var(--canvas); stroke: #d9a84e; stroke-width: 1.5; }
    .metal { fill: #b6bdc3; stroke: #6c747a; stroke-width: 1.5; }
    .mesh { fill: #5b6268; stroke: #2f3438; }
    .cap { fill: #1d1f22; stroke: #000; }
    .cap-top { fill: #33373b; }
    .buzzer-body { fill: #17191b; stroke: #000; stroke-width: 2; }
    .buzzer-ring { fill: #26292d; stroke: #3b4045; }
    .brass { fill: #d9a84e; }
    .led-dome { fill: #e23a2e; stroke: #8f1d15; stroke-width: 1.5; }
    .led-rim { fill: #b8271d; }
    .seven-window { fill: #150b0b; stroke: #000; }
    .seven-off { fill: #331613; }
    .dht { fill: #eef0ea; stroke: #a7aba2; stroke-width: 1.5; }
    .slot { fill: #9aa097; }
    .pad { fill: #d9a84e; stroke: #5b4416; stroke-width: .8; }
    .pad-hole { fill: #101214; }
    .silk { fill: #f2efe0; font: 700 12px var(--sans); text-anchor: middle; }
    .silk.big { fill: #1b1d20; font-size: 17px; }
    .silk.tiny { fill: #3a3f43; font-size: 8px; }
    .silk.huge { font: 700 26px var(--sans); }
    .pin-name { fill: #f2efe0; font: 7.5px var(--mono); }
    .pin-name.dark { fill: var(--vanilla); font-size: 10px; }
    .sym-title { fill: var(--vanilla); font: 700 16px var(--hand); text-anchor: middle; }
    .resistor-body { fill: #d9b98a; stroke: #7a5a2c; stroke-width: 1.4; }
    .band { stroke: none; }
    .b1 { fill: #a16207; } .b2 { fill: #1c1f22; } .b3 { fill: #b91c1c; } .b4 { fill: #c9a227; }
    .sym { fill: none; stroke: var(--vanilla); stroke-width: 1.8; }
    .sym-line { fill: none; stroke: var(--vanilla); stroke-width: 1.8; stroke-linecap: round; }
  `,
})
export class PartArt {
  readonly art = input.required<string>();
  readonly width = input.required<number>();
  readonly height = input.required<number>();
  readonly pins = input.required<UnitPin[]>();
  readonly category = input<string>('');
  readonly seed = input('part');
  readonly title = input('');
  protected readonly digitX = DIGIT_X;
  protected readonly digitY = DIGIT_Y;
  protected readonly colonX = COLON_X;
  protected readonly segmentPaths = SEGMENT_PATHS;
  /** Tiny parts have nowhere to print names; their pin names appear on hover instead. */
  private readonly labelled = computed(() => !['button', 'buzzer', 'led', 'resistor'].includes(this.art()));
  protected readonly symbol = computed(() => this.category());
  protected readonly outline = computed(() => sketchRect(this.width(), this.height(), this.seed()));

  protected showLabel(pin: UnitPin): boolean {
    return this.labelled() && pin.primary;
  }

  protected switchPath(): string {
    const x = this.width() / 2;
    const y = this.height() - 16;
    return `M${x - 24} ${y}h12l22 -11M${x + 10} ${y}h14M${x - 12} ${y}m0 0`;
  }

  protected speakerPath(): string {
    const x = this.width() / 2;
    const y = this.height() - 16;
    return `M${x - 18} ${y - 6}h8v12h-8ZM${x - 10} ${y - 6}l12 -8v28l-12 -8`;
  }
}
