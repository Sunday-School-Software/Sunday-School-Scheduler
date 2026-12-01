import { ServerFacade } from "../../network/ServerFacade.ts";
import type { Assignment, ResponseStatus, SavedResponse } from "../Assignment.ts";
import type { Class, ScheduledClass } from "../Schedule.ts";

export class ClassService {
  private serverFacade = new ServerFacade();

  // The signed-in user's assignments for the next 4 Sundays, soonest first.
  public async listAssignments(token: string): Promise<Assignment[]> {
    return this.serverFacade.listAssignments(token);
  }

  // Adds a class on one Sunday and returns it with its new ID. Leaders and
  // admins only.
  public async createClass(
    token: string,
    name: string,
    date: string,
    numTeachers: number,
  ): Promise<Class> {
    return this.serverFacade.createClass(token, name, date, numTeachers);
  }

  // Every class on the next 4 Sundays and who's assigned to it, sorted by date
  // and then by name. Leaders and admins only.
  public async listSchedule(token: string): Promise<ScheduledClass[]> {
    return this.serverFacade.listSchedule(token);
  }

  // Assigns the person to an open slot in the class, as pending. Leaders and
  // admins only.
  public async assignTeacher(token: string, classId: string, personId: string): Promise<void> {
    return this.serverFacade.assignTeacher(token, classId, personId);
  }

  // Replaces one of the class's teachers with another person, as pending.
  // Leaders and admins only.
  public async reassignTeacher(
    token: string,
    classId: string,
    fromPersonId: string,
    toPersonId: string,
  ): Promise<void> {
    return this.serverFacade.reassignTeacher(token, classId, fromPersonId, toPersonId);
  }

  // Records one of the class's teachers' answers for them. Leaders and
  // admins only.
  public async recordResponse(
    token: string,
    classId: string,
    personId: string,
    status: ResponseStatus,
  ): Promise<void> {
    return this.serverFacade.recordResponse(token, classId, personId, status);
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
