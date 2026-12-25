/** How many effects of a group are on. */
export function Badge({ on, of }: { on: number; of: number }) {
  return (
    <span className={`badge${on ? ' is-on' : ''}`}>
      {on}/{of}
    </span>
  );
}
