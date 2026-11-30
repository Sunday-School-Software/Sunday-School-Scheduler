import { ServerFacade } from "../../network/ServerFacade.ts";
import type { Assignment, ResponseStatus, SavedResponse } from "../Assignment.ts";
import type { ScheduledClass } from "../Schedule.ts";

export class ClassService {
  private serverFacade = new ServerFacade();

  // The signed-in user's assignments for the next 4 Sundays, soonest first.
  public async listAssignments(token: string): Promise<Assignment[]> {
    return this.serverFacade.listAssignments(token);
  }

  // Every class on the next 4 Sundays and who's assigned to it, sorted by date
  // and then by name. Leaders and admins only.
  public async listSchedule(token: string): Promise<ScheduledClass[]> {
    return this.serverFacade.listSchedule(token);
  }

  // Saves the signed-in user's answer for one of their classes, and says
  // whether the leaders were emailed about it.
  public async updateAssignment(
    token: string,
    classId: string,
    status: ResponseStatus,
  ): Promise<SavedResponse> {
    return this.serverFacade.updateAssignment(token, classId, status);
  }
}
