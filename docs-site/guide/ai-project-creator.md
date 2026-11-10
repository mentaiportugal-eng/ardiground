---
title: AI Project Creator
description: Describe an idea and get a board and parts that work together.
---

# AI Project Creator

Open **AI Project Creator** in the side menu and describe what you want to build, in your own words. Mention what it should do, what it should show, and how it's powered if you know.

> A Pomodoro timer for kids with a colourful display, two buttons and a buzzer.

## What happens next

1. **Questions.** If something important is unclear, Ardiground asks a few short questions first.
2. **A board and parts.** It proposes a development board and the components, chosen only from the [Hardware Library](./hardware-library.md), with a reason for each.
3. **Checks.** Before you see the proposal, rules check that the parts work together: supply voltages, logic levels, pins, buses and I²C addresses. A proposal that fails is sent back to the AI to fix; if it still fails, you see the problems rather than a broken design.
4. **You decide.** Swap parts, change quantities, and confirm. Your edits are checked again without calling the AI.
5. **Your project.** Confirming creates the project with its circuit and code, and opens it.

:::note
If something you asked for has no matching part in the library, it's reported as a gap instead of being filled with an invented part.
:::

Each step uses AI tokens from your daily allowance; see [AI usage](./ai-usage.md).
