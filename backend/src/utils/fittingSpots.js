/* Where a tracker is usually hidden, by vehicle type. The technician picks a type,
   then a place from its list, or writes their own under "Somewhere else". */
export const VEHICLE_TYPES = [
  {
    key: 'motorcycle',
    label: 'Motorcycle',
    spots: [
      'Under the seat',
      'Inside the battery compartment',
      'Behind the side body panel',
      'Inside the front headlight cover',
      'Under the fuel tank (if there is enough space)',
      'Inside the rear tail section',
      'Behind the front fairing (sports bikes)',
    ],
  },
  {
    key: 'car',
    label: 'Car',
    spots: [
      'Behind the dashboard',
      'Under the steering wheel panel',
      'Behind the glove compartment',
      'Inside the fuse box compartment',
      'Behind the instrument cluster',
      'Under the driver\'s seat',
      'Inside the side pillar trim',
      'Near the main wiring harness',
    ],
  },
  {
    key: 'truck',
    label: 'Truck',
    spots: [
      'Behind the dashboard',
      'Under the steering wheel panel',
      'Inside the fuse box compartment',
      'Behind the instrument cluster',
      'Inside the driver\'s cabin side panel',
      'Behind the glove compartment',
      'Inside the sleeper cabin (if available)',
      'Under the driver\'s seat',
      'Inside a protected electrical compartment',
      'Near the vehicle\'s main wiring harness',
    ],
  },
];

export const OTHER_SPOT = 'other';

export const vehicleTypeKeys = VEHICLE_TYPES.map((type) => type.key);

/** Returns the words stored for the job, or throws a plain message. */
export function describeFitting({ vehicleType, spot, other }) {
  const type = VEHICLE_TYPES.find((entry) => entry.key === vehicleType);
  if (!type) return { error: 'Choose the vehicle type: motorcycle, car or truck.' };
  if (spot === OTHER_SPOT) {
    const own = String(other ?? '').trim().slice(0, 200);
    if (!own) return { error: 'Write where the device was fitted.' };
    return { text: `${type.label} · ${own}`, vehicleType: type.key, fittingSpot: OTHER_SPOT };
  }
  const index = type.spots.indexOf(spot);
  if (index === -1) return { error: 'Choose one of the places listed for this vehicle type.' };
  return { text: `${type.label} · ${type.spots[index]}`, vehicleType: type.key, fittingSpot: type.spots[index] };
}
