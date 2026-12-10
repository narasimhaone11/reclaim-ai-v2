import { CAMPUS_ZONES, type CampusZone } from '../../shared/constants/domain.ts';

interface CampusLocationInputProps {
  idPrefix: string;
  campusZone: CampusZone;
  customSpot: string;
  onZoneChange: (zone: CampusZone) => void;
  onCustomSpotChange: (value: string) => void;
  zoneLabel?: string;
  spotLabel?: string;
  error?: string;
}

export function buildVenueLabel(zone: CampusZone, customSpot: string): string {
  const trimmed = customSpot.trim();
  if (zone === 'Other') {
    return trimmed || 'Other campus area';
  }
  return trimmed ? `${zone} — ${trimmed}` : zone;
}

export function CampusLocationInput({
  idPrefix,
  campusZone,
  customSpot,
  onZoneChange,
  onCustomSpotChange,
  zoneLabel = 'Campus area',
  spotLabel = 'Specific spot (optional)',
  error,
}: CampusLocationInputProps) {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <span
          id={`${idPrefix}-zone-label`}
          className="block text-sm font-medium text-[#102421]"
        >
          {zoneLabel}
        </span>
        <div
          role="radiogroup"
          aria-labelledby={`${idPrefix}-zone-label`}
          className="grid grid-cols-2 gap-2 sm:grid-cols-3"
        >
          {CAMPUS_ZONES.map((zone) => {
            const selected = campusZone === zone;
            return (
              <button
                key={zone}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onZoneChange(zone)}
                className={`min-h-[44px] rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73] ${
                  selected
                    ? 'border-[#087F73] bg-[#E9F5F3] text-[#087F73] font-semibold'
                    : 'border-[#DCE4E1] bg-white text-[#102421] hover:bg-[#F7F9F8]'
                }`}
              >
                {zone}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor={`${idPrefix}-custom-spot`}
          className="block text-sm font-medium text-[#102421]"
        >
          {campusZone === 'Other' ? 'Where on campus?' : spotLabel}
        </label>
        <input
          id={`${idPrefix}-custom-spot`}
          type="text"
          value={customSpot}
          onChange={(e) => onCustomSpotChange(e.target.value)}
          maxLength={140}
          placeholder={
            campusZone === 'Other'
              ? 'e.g., Shuttle stop near east gate'
              : 'e.g., 2nd floor study desk or near counter'
          }
          aria-invalid={Boolean(error)}
          className="min-h-[44px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3.5 py-2.5 text-sm text-[#102421] placeholder:text-[#7B8E8A] focus:border-[#087F73] focus:outline-none focus:ring-2 focus:ring-[#087F73]/20"
        />
        {error ? <p className="text-xs text-red-700">{error}</p> : null}
      </div>
    </div>
  );
}
