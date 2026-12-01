import { formatDate } from "../dates.ts";
import type { ResponseStatus } from "../model/Assignment.ts";
import type { Person } from "../model/Person.ts";
import type { Class, ScheduledTeacher } from "../model/Schedule.ts";
import { ClassService } from "../model/service/ClassService.ts";
import { UserService } from "../model/service/UserService.ts";
import { SignedInPresenter, type SignedInView } from "./Presenter.ts";

export interface AssignTeacherView extends SignedInView {
  setPeople: (people: Person[]) => void;
  setIsSaving: (isSaving: boolean) => void;
  // Called once the API has saved the change, with a sentence describing it.
  teacherSaved: (message: string) => void;
}

// Picks a person for one class, to fill an open slot or replace a teacher,
// or records a teacher's answer for them.
export class AssignTeacherPresenter extends SignedInPresenter<AssignTeacherView> {
  private _classService = new ClassService();
  private _userService = new UserService();

  public constructor(view: AssignTeacherView) {
    super(view);
  }

  public get classService() {
    return this._classService;
  }

  public get userService() {
    return this._userService;
  }

  public async loadPeople(token: string) {
    await this.doFailureReportingOperation(async () => {
      this.view.setPeople(await this.userService.listPeople(token));
    });
  }

  public async assign(token: string, scheduled: Class, person: Person) {
    await this.save(
      () => this.classService.assignTeacher(token, scheduled.classId, person.personId),
      `Assigned ${person.name} to ${scheduled.name} on ${formatDate(scheduled.date)}.`,
    );
  }

  public async reassign(token: string, scheduled: Class, from: ScheduledTeacher, to: Person) {
    await this.save(
      () => this.classService.reassignTeacher(token, scheduled.classId, from.personId, to.personId),
      `Replaced ${from.personName} with ${to.name} in ${scheduled.name} on ${formatDate(scheduled.date)}.`,
    );
  }

  public async recordResponse(
    token: string,
    scheduled: Class,
    teacher: ScheduledTeacher,
    status: ResponseStatus,
  ) {
    const answer = status === "confirmed" ? "confirmed" : "asked for a substitute";
    await this.save(
      () => this.classService.recordResponse(token, scheduled.classId, teacher.personId, status),
      `Recorded that ${teacher.personName} ${answer} for ${scheduled.name} on ${formatDate(scheduled.date)}.`,
    );
  }

  // The API's 404 and 409 messages say what went wrong, such as a class that
  // already has all its teachers.
  private async save(operation: () => Promise<void>, message: string) {
    this.view.setIsSaving(true);
    await this.doFailureReportingOperation(
      async () => {
        await operation();
        this.view.teacherSaved(message);
      },
      () => this.view.setIsSaving(false),
    );
  }
}
