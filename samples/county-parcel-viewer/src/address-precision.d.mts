export type GeocodePlaceKind = "house" | "street" | "weak";

export interface GeocodePlace {
  readonly placeClass: string;
  readonly placeType: string;
  readonly score: number;
}

export function geocodePlaceKind(place: GeocodePlace): GeocodePlaceKind;
export function matchedPlaceName(address: string): string;
