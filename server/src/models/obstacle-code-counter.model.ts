import { Schema, model } from 'mongoose';

// Internal sequence allocator for generated obstacle codes. One document per
// year prefix (e.g. `OBS-2026-`) hands out monotonically increasing numbers
// through atomic `$max`/`$inc` updates, so two concurrent blocked inspections
// can never receive the same code. The unique index on `Obstacle.code` remains
// the final backstop.
export interface ObstacleCodeCounterDocument {
  _id: string;
  sequence: number;
}

const obstacleCodeCounterSchema = new Schema<ObstacleCodeCounterDocument>(
  {
    _id: { type: String, required: true },
    sequence: { type: Number, required: true },
  },
  { versionKey: false },
);

export const ObstacleCodeCounterModel = model<ObstacleCodeCounterDocument>(
  'ObstacleCodeCounter',
  obstacleCodeCounterSchema,
);
