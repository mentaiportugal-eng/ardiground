/** Starting points. Each is only a prompt, so all hardware still comes from the creator flow. */
export interface ProjectTemplate {
  id: string;
  title: string;
  blurb: string;
  prompt: string;
}

export const TEMPLATES: ProjectTemplate[] = [
  {
    id: 'pomodoro',
    title: 'Kids Pomodoro timer',
    blurb: 'Countdown, colour display, buttons and a buzzer.',
    prompt:
      'I want to build a Pomodoro timer for kids. It should have a colourful display, buttons to start and pause the timer, and sound notifications when each session finishes.',
  },
  {
    id: 'greenhouse',
    title: 'Greenhouse monitor',
    blurb: 'Temperature and humidity with a Wi-Fi alert.',
    prompt:
      'A greenhouse monitor that measures temperature and humidity, shows them on a small screen and sends a Wi-Fi alert above 30 °C.',
  },
  {
    id: 'parking',
    title: 'Parking distance helper',
    blurb: 'Measures the gap to the wall and signals when to stop.',
    prompt:
      'A garage parking helper that measures how far my car is from the wall and turns on a light when I should stop.',
  },
  {
    id: 'doorbell',
    title: 'Quiet doorbell',
    blurb: 'A button, a soft tone and a light for noisy rooms.',
    prompt:
      'A doorbell with one button by the door that plays a soft tone and flashes a light, so people can notice it in a noisy room.',
  },
  {
    id: 'plant',
    title: 'Desk climate display',
    blurb: 'A small screen showing how comfortable the room is.',
    prompt:
      'A small desk display that shows room temperature and humidity and warns me with a beep when the air gets too dry.',
  },
  {
    id: 'reaction',
    title: 'Reaction game',
    blurb: 'A light, a button and a score on a screen.',
    prompt:
      'A two-minute reaction game: a light turns on at random, I press a button as fast as I can, and a small screen shows my time and best score.',
  },
];
