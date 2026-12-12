import mongoose, { Schema, type Document } from 'mongoose';
import type { AgentTeamReport } from '@/lib/agents/team';

const { model, models } = mongoose;

export interface AgentRunDocument extends Document {
  actor: string;
  runAt: Date;
  report: AgentTeamReport;
}

const AgentRunSchema = new Schema<AgentRunDocument>({
  actor: { type: String, required: true, maxlength: 200 },
  runAt: { type: Date, required: true, default: Date.now, index: true },
  report: { type: Schema.Types.Mixed, required: true }
}, { timestamps: false, minimize: false });

AgentRunSchema.index({ runAt: -1 });

export const AgentRun = models.AgentRun ?? model<AgentRunDocument>('AgentRun', AgentRunSchema);
