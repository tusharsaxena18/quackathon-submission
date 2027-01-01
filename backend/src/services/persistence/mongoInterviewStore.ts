// MongoDB storage for Hot Seat interviews. It uses the application's existing Db and never connects on its own.
import type { Collection, Db } from "mongodb";
import { isSessionId, type InterviewStore } from "../../agents/hot-seat/interviewStore";
import { InterviewSessionSchema, type InterviewSession } from "../../agents/hot-seat/types";
import { cleanForMongo as clean } from "./mongoAgentStorage";

export class MongoInterviewStore implements InterviewStore {
    private readonly interviews: Collection<InterviewSession>;

    constructor(db: Db) {
        this.interviews = db.collection<InterviewSession>("hot_seat_interviews");
    }

    async ensureIndexes(): Promise<void> {
        await this.interviews.createIndex({ id: 1 }, { unique: true });
    }

    async save(session: InterviewSession): Promise<void> {
        await this.interviews.replaceOne({ id: session.id }, clean(session), { upsert: true });
    }

    async load(id: string): Promise<InterviewSession | null> {
        if (!isSessionId(id)) return null;
        const parsed = InterviewSessionSchema.safeParse(await this.interviews.findOne({ id }, { projection: { _id: 0 } }));
        return parsed.success ? parsed.data : null;
    }
}
