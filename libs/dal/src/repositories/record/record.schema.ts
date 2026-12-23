import { Schema } from 'mongoose';

const RecordSchema = new Schema({
  index: {
    type: Number,
    index: true,
  },
  isValid: Boolean,
  errors: Schema.Types.Mixed,
  warnings: Schema.Types.Mixed,
  record: Schema.Types.Mixed,
  updated: Schema.Types.Mixed,
});

// Review tabs page valid/invalid records in index order
RecordSchema.index({ isValid: 1, index: 1 });

export { RecordSchema };
