const PLACES = 'notesparrow.places';

const places = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(PLACES) ?? '{}');
  } catch {
    return {};
  }
};

/** The page that was open last in a note, on this device. */
export const placeIn = (item: string): string | undefined => places()[item];

export const keepPlace = (item: string, page: string) => localStorage.setItem(PLACES, JSON.stringify({ ...places(), [item]: page }));
