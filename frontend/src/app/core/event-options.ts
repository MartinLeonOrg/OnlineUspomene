export const choices = {
  photos: 'Dodavanje fotografija',
  video: 'Dodavanje videa',
  gallery: 'Galerija za goste',
  book: 'Knjiga dojmova',
  camera: 'Kamera u aplikaciji',
  continuous: 'Uzastopno fotografiranje',
  burst: 'Serija fotografija držanjem okidača',
  gestures: 'Zum prstima i fokus na dodir',
  booth: 'Fotokabina s tri fotografije',
  tasks: 'Foto izazovi',
  hearts: 'Reakcije srcem',
  filter: 'Filtriranje po gostu',
  refresh: 'Osvježavanje svakih 30 sekundi',
  zip: 'Preuzimanje fotografija u ZIP-u',
  slideshow: 'Projekcija fotografija uživo',
};
export type Flag = keyof typeof choices;
export type EventOptions = Record<Flag, boolean> & {
  challenges: string[];
  welcome: string;
  cover: string;
  color: string;
  font: string;
};
export function eventOptions(saved?: Partial<EventOptions>): EventOptions {
  return {
    photos: true,
    video: true,
    gallery: true,
    camera: true,
    continuous: true,
    burst: false,
    gestures: false,
    booth: false,
    hearts: false,
    filter: false,
    refresh: false,
    zip: false,
    slideshow: false,
    book: false,
    tasks: false,
    welcome: '',
    cover: '',
    color: '',
    font: '',
    ...saved,
    challenges: [...(saved?.challenges ?? [])],
  };
}
