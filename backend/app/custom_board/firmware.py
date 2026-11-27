"""Firmware for a custom board: the microcontroller block's pins, named after their nets.

The same rule as for dev boards holds: every pin number is in `ardiground_pins.h`, generated
from the design, and code may only use its names. A net on one of the microcontroller's pin
ports becomes `<NET>_PIN`, set to the value Arduino code uses for that pin under the block's
core (from the block's cited pin map).
"""

import re

from app.circuit.schemas.pin_assignment import PinAssignment
from app.custom_board.library import BlockDef, library
from app.schemas.project_spec import CustomBoard

# Blocks that hold a part from the hardware catalogue, so code may use that part's library.
CATALOGUE_EQUIVALENTS = {"input-dht22": "aosong-am2302-dht22"}


def catalogue_parts(board: CustomBoard | None) -> set[str]:
    """The catalogue parts a custom board's blocks hold (a DHT22 input holds an AM2302)."""
    if board is None:
        return set()
    return {
        CATALOGUE_EQUIVALENTS[b.block] for b in board.blocks if b.block in CATALOGUE_EQUIVALENTS
    }


def mcu_block(board: CustomBoard) -> BlockDef | None:
    if board.mcu is None:
        return None
    instance = next((b for b in board.blocks if b.instance_id == board.mcu), None)
    block = library().get(instance.block) if instance else None
    return block if block is not None and block.mcu is not None else None


def constant_name(net: str) -> str:
    cleaned = re.sub(r"[^A-Z0-9]+", "_", net.upper()).strip("_") or "NET"
    if cleaned[0].isdigit():
        cleaned = f"NET_{cleaned}"
    return f"{cleaned}_PIN"


def pin_assignments(board: CustomBoard) -> list[PinAssignment]:
    """The microcontroller's wired pins, in the order the nets are listed."""
    block = mcu_block(board)
    if block is None or block.mcu is None or board.mcu is None:
        return []
    assignments: list[PinAssignment] = []
    taken: set[str] = set()
    for net in board.nets:
        for member in net.members:
            port = block.port(member.port) if member.instance_id == board.mcu else None
            if port is None or port.kind not in ("digital_io", "analog_in"):
                continue
            name, n = constant_name(net.name), 2
            while name in taken:
                name, n = f"{constant_name(net.name)[:-4]}_{n}_PIN", n + 1
            taken.add(name)
            # A pin that goes to a library module is that module's pin: the simulator and the
            # circuit checks look for the part and its pin, not the controller's.
            module = next(
                (
                    (part, int(m.port))
                    for m in net.members
                    for part in board.parts
                    if part.module and part.instance_id == m.instance_id and m.port.isdigit()
                ),
                None,
            )
            owner, owner_pin = board.mcu, port.name
            if module is not None and 1 <= module[1] <= len(module[0].module_pins):
                owner, owner_pin = module[0].instance_id, module[0].module_pins[module[1] - 1]
            assignments.append(
                PinAssignment(
                    signal=name,
                    instance_id=owner,
                    unit=0,
                    part_pin=owner_pin,
                    board_pin=port.name,
                    arduino_pin=block.mcu.arduino_pins[port.name],
                    signal_type="analog" if port.kind == "analog_in" else "digital",
                    voltage=None,
                )
            )
    return assignments
