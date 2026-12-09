export function paced(task: () => void, everyMs: number): { call: () => void; stop: () => void } {
  let resting: ReturnType<typeof setTimeout> | null = null;
  let again = false;
  const run = () => {
    again = false;
    resting = setTimeout(() => {
      resting = null;
      if (again) run();
    }, everyMs);
    task();
  };
  return {
    call: () => {
      if (resting === null) run();
      else again = true;
    },
    stop: () => {
      if (resting !== null) clearTimeout(resting);
      resting = null;
      again = false;
    },
  };
}
