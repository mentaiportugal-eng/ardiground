"""What is printed on each board, and where its official CAD data lives.

Label positions are in millimetres on the store's top-down photo: x right, y down, measured on
a grid of `grid` millimetres. They are scaled to the real PCB size when drawn. Only text that can
be read in the photo is reproduced, and the photos themselves are not stored here.
"""

DOCS = 'https://raw.githubusercontent.com/arduino/docs-content/main/content/hardware/'
STORE = 'https://store.arduino.cc/'
NANO_GRID = (45.0, 18.0)
MODULINO_GRID = (25.4, 41.0)
PIN_ROWS = (16.8, 19.35, 21.9, 24.45)

# CAD placeholder colour -> real colour from the store photo, metallic, roughness.
JST_CREAM = {(0.47, 0.47, 0.47): ('#efe6d2', 0.0, 0.55)}
TACT_SWITCH = {
    (0.55, 0.04, 0.02): ('#e6e0d4', 0.0, 0.45),
    (0.25, 0.25, 0.25): ('#c9ced2', 0.9, 0.4),
}


def modulino_labels():
    return [('pin_labels', ('GND', '3V3', 'SDA', 'SCL'), PIN_ROWS), ('corner',)]


def nano_row(y, names, plate=None):
    items = [('pad_text', i, y, name) for i, name in enumerate(names) if name]
    if plate is not None:
        items.append(('pad_plate', plate, y))
    return items


def _modulino(name, sku, folder, mask, icon=None, labels=True, extra=(), recolour=None):
    recolour = recolour or {}
    items = list(modulino_labels()) if labels else [('corner',)]
    if icon:
        items.append(icon)
    items.extend(extra)
    return {
        'product': f'Modulino {name}', 'sku': sku, 'grid': MODULINO_GRID, 'mask': mask, 'ring': '#b39f58', 'items': items,
        'cad': f'{DOCS}modulino/modulino-nodes/{folder}/downloads/{sku}-step.zip',
        'store': f'{STORE}collections/modulino/products/{folder}', 'source': 'step', 'recolour': {**JST_CREAM, **recolour},
    }


NANO_TOP = ['D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', None, 'RST', 'RX0', 'TX1']

BOARDS = {
    'arduino-nano-esp32': {
        'product': 'Arduino Nano ESP32', 'sku': 'ABX00083', 'grid': NANO_GRID, 'mask': '#10364f', 'ring': '#c9a85c', 'source': 'step',
        'cad': DOCS + 'nano/boards/nano-esp32/downloads/ABX00083-step.zip', 'store': STORE + 'products/nano-esp32', 'drop_tall_rows': True,
        'items': [
            ('zone', [(20.8, 1.2), (30.2, 1.2), (30.2, 16.2), (23.2, 16.2), (20.8, 13.8)], '#045d64'),
            ('hole_mark', 2.2, 2.1, 0.8), ('hole_mark', 42.9, 2.1, 0.8), ('hole_mark', 2.2, 15.9, 0.8), ('hole_mark', 42.9, 15.9, 0.8),
            *nano_row(2.55, NANO_TOP, plate=11),
            *nano_row(15.25, ['D13', '3.3V', 'B0', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'VBUS', 'B1', None, 'VIN'], plate=13),
            ('text', 'RST', 9.2, 11.3, 1.0, 90),
            ('plate', 22.8, 3.5, 26.6, 8.6, 'ESP32', 1.25, 90, 'NANO'),
            ('logo_v', 24.5, 12.4, 1.15),
            ('text', 'ARDUINO', 26.6, 12.0, 1.0, 90, 5.6),
        ],
    },
    'arduino-nano-matter': {
        'product': 'Arduino Nano Matter', 'sku': 'ABX00112', 'grid': NANO_GRID, 'mask': '#053f6d', 'ring': '#c9a85c', 'source': 'step',
        'cad': DOCS + 'nano/boards/nano-matter/downloads/ABX00112-step.zip', 'store': STORE + 'products/nano-matter',
        'items': [
            *nano_row(2.55, NANO_TOP, plate=11),
            *nano_row(15.25, ['D13', '3.3V', 'AREF', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', '5V', 'NC', None, 'VIN'], plate=13),
            ('text', 'RST', 11.0, 5.9, 1.0, 0),
            ('plate', 36.6, 3.2, 41.0, 8.2, 'MATTER', 1.05, 90, 'NANO'),
            ('logo_v', 38.7, 12.2, 1.15),
            ('text', 'ARDUINO', 40.9, 11.9, 1.0, 90, 5.6),
        ],
    },
    'arduino-nano-33-ble': {
        'product': 'Arduino Nano 33 BLE', 'sku': 'ABX00030', 'grid': NANO_GRID, 'mask': '#1f3a63', 'ring': '#c9a85c', 'source': 'eagle',
        'cad': DOCS + 'nano/boards/nano-33-ble/downloads/ABX00030-cad-files.zip', 'store': STORE + 'products/arduino-nano-33-ble', 'file': 'NANO33BLE_V4.0.brd',
        'items': [('text', 'ARDUINO.CC', 15.5, 3.1, 1.0, 0), ('text', 'ON', 3.9, 3.4, 1.05, 0), ('text', 'RST', 14.3, 8.7, 1.05, 0), ('text', 'L', 3.4, 14.2, 1.05, 0)],
    },
    'arduino-nano-33-iot': {
        'product': 'Arduino Nano 33 IoT', 'sku': 'ABX00027', 'grid': NANO_GRID, 'mask': '#153d5e', 'ring': '#c9a85c', 'source': 'eagle',
        'cad': DOCS + 'nano/boards/nano-33-iot/downloads/ABX00027-cad-files.zip', 'store': STORE + 'products/arduino-nano-33-iot', 'file': 'NANO33IoTV2.0.brd',
        'items': [('text', 'ARDUINO.CC', 13.3, 3.1, 1.0, 0), ('text', 'ON', 3.9, 3.4, 1.05, 0), ('text', 'RST', 14.8, 9.1, 1.05, 0), ('text', 'L', 3.4, 14.2, 1.05, 0)],
    },
    'arduino-nano-every': {
        'product': 'Arduino Nano Every', 'sku': 'ABX00028', 'grid': NANO_GRID, 'mask': '#1e4767', 'ring': '#c9a85c', 'source': 'mount',
        'cad': DOCS + 'nano/boards/nano-every/downloads/ABX00028-cad-files.zip', 'store': STORE + 'products/nano-every', 'file': 'NANOEveryV4.0.mnt',
        'items': [('text', 'ARDUINO.CC', 16.5, 3.1, 1.0, 0), ('text', 'ON', 4.5, 3.5, 1.05, 0), ('text', 'RST', 14.6, 9.0, 1.05, 0), ('text', 'L', 3.5, 14.5, 1.05, 0), ('text', 'TX', 24.9, 7.3, 1.05, 0), ('text', 'RX', 27.3, 7.3, 1.05, 0)],
    },
    'arduino-nano-motor-carrier': {
        'product': 'Arduino Nano Motor Carrier', 'sku': 'ABX00041', 'grid': (80.0, 50.0), 'mask': '#035c89', 'ring': '#c9a85c', 'source': 'altium',
        'cad': DOCS + 'nano/carriers/nano-motor-carrier/downloads/ABX00041-cad-files.zip', 'store': STORE + 'collections/nano-family/products/arduino-nano-motor-carrier',
        'file': 'Public_NANOMotorCarrier.PcbDoc',
        'part_colours': [('TerminalBlock', '#2f96d8', 0, 80), ('Header 3 pin', '#ef8a22', 29, 48), ('Header 3 pin', '#efe6d2', 0, 80)],
        'items': [
            ('plate', 40.0, 14.3, 60.2, 16.0, 'NANO MOTOR CARRIER', 1.25, 0, None),
            ('text', 'ARDUINO.CC', 62.0, 19.4, 1.05, 0),
            ('text', 'A6', 15.6, 2.6, 1.0, 90), ('text', 'A7', 25.3, 2.6, 1.0, 90),
            ('text', 'SERVO3', 34.2, 3.3, 1.0, 90), ('text', 'SERVO1', 44.0, 3.3, 1.0, 90),
            ('text', 'CHRG', 2.1, 5.0, 0.95, 0), ('text', 'M3-', 55.2, 7.0, 1.0, 0), ('text', 'M3+', 59.3, 7.0, 1.0, 0), ('text', 'M1-', 67.3, 7.0, 1.0, 0), ('text', 'M1+', 71.6, 7.0, 1.0, 0),
            ('text', 'SERVO4', 34.2, 46.6, 1.0, 90), ('text', 'SERVO2', 44.0, 46.6, 1.0, 90),
            ('text', 'A3', 15.6, 47.4, 1.0, 90), ('text', 'A2', 25.3, 47.4, 1.0, 90),
            ('text', 'M4-', 55.2, 43.0, 1.0, 0), ('text', 'M4+', 59.3, 43.0, 1.0, 0), ('text', 'M2-', 67.3, 43.0, 1.0, 0), ('text', 'M2+', 71.6, 43.0, 1.0, 0),
        ],
    },
    'arduino-modulino-matrix': _modulino('LED Matrix', 'ABX00152', 'modulino-matrix', '#0b4f7c', labels=False),
    'arduino-modulino-hub': _modulino('Hub', 'ABX00100', 'modulino-hub', '#1a4b73', labels=False),
    'arduino-modulino-extender': _modulino('Extender', 'ABX00174', 'modulino-extender', '#044d78', icon=('icon', 'wave', 22.4, 11.4)),
    'arduino-modulino-latch': _modulino('Latch Relay', 'ABX00138', 'modulino-latch', '#024e78', extra=[('text', 'SET', 1.3, 11.0, 1.1, 270), ('text', 'RESET', 1.3, 31.5, 1.1, 270)]),
    'arduino-modulino-light': _modulino('Light', 'ABX00111', 'modulino-light', '#015a8f', icon=('icon', 'sun', 22.8, 11.0)),
    'arduino-modulino-joystick': _modulino('Joystick', 'ABX00135', 'modulino-joystick', '#034d78'),
    'arduino-modulino-vibro': _modulino('Vibro', 'ABX00130', 'modulino-vibro', '#015d90', icon=('icon', 'vibro', 22.7, 11.6)),
    'arduino-modulino-buttons': _modulino('Buttons', 'ABX00110', 'modulino-buttons', '#025888', icon=('icon', 'dots', 21.8, 10.9), recolour=TACT_SWITCH, extra=[('text', 'A', 5.1, 10.0, 1.8, 270), ('text', 'B', 5.1, 20.0, 1.8, 270), ('text', 'C', 5.1, 30.1, 1.8, 270)]),
    'arduino-modulino-pixels': _modulino('Pixels', 'ABX00109', 'modulino-pixels', '#025888', icon=('icon', 'led', 22.5, 11.2)),
    'arduino-modulino-buzzer': _modulino('Buzzer', 'ABX00108', 'modulino-buzzer', '#025a8a', icon=('icon', 'speaker', 22.8, 11.5), recolour={(0.52, 0.28, 0.0): ('#1b1b1a', 0.0, 0.6)}),
    'arduino-modulino-knob': _modulino('Knob', 'ABX00107', 'modulino-knob', '#025a8a', icon=('icon', 'dial', 23.0, 11.4)),
}
