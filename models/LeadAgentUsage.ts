import mongoose, { Schema, type Document } from 'mongoose';

const { model, models } = mongoose;

/** One document per UTC day: the shared usage counter for the Apex AI Lead Agent (separate from the website assistant's). Counts only - never any lead or customer content. */
export interface LeadAgentUsageDocument extends Document {
  day: string;
  requests: number;
  tokens: number;
  expireAt: Date;
}

const LeadAgentUsageSchema = new Schema<LeadAgentUsageDocument>(
  {
    day: { type: String, required: true, unique: true },
    requests: { type: Number, default: 0 },
    tokens: { type: Number, default: 0 },
    expireAt: { type: Date, required: true }
  },
  { timestamps: true }
);
LeadAgentUsageSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const LeadAgentUsage = models.LeadAgentUsage ?? model<LeadAgentUsageDocument>('LeadAgentUsage', LeadAgentUsageSchema);
