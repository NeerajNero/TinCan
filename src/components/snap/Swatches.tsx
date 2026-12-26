import { Pressable } from "@/components/ui/Pressable";
import { cn } from "@/lib/cn";
import { EDIT_COLORS } from "@/lib/media/edits";

/** The editor's six colours in a row. */
export function Swatches({ name, value, onChange }: { name: string; value: string; onChange: (color: string) => void }) {
  return (
    <div role="group" aria-label={name} className="flex">
      {EDIT_COLORS.map((c) => (
        <Pressable key={c.value} aria-label={c.name} aria-pressed={c.value === value} onClick={() => onChange(c.value)} className="tap grid shrink-0 place-items-center">
          <span className={cn("size-7 rounded-full border-2 border-surface shadow-[0_0_0_1px_var(--muted)]", c.value === value && "shadow-[0_0_0_3px_var(--accent)]")} style={{ backgroundColor: c.value }} />
        </Pressable>
      ))}
    </div>
  );
}
