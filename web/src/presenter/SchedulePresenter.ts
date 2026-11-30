import type { ScheduledClass } from "../model/Schedule.ts";
import { ClassService } from "../model/service/ClassService.ts";
import { SignedInPresenter, type SignedInView } from "./Presenter.ts";

export interface ScheduleView extends SignedInView {
  setIsLoading: (isLoading: boolean) => void;
  setSchedule: (schedule: ScheduledClass[]) => void;
}

export class SchedulePresenter extends SignedInPresenter<ScheduleView> {
  private _classService = new ClassService();
  private latestRequest = 0;

  public constructor(view: ScheduleView) {
    super(view);
  }

  public get classService() {
    return this._classService;
  }

  public async loadSchedule(token: string) {
    this.view.setIsLoading(true);
    await this.fetchSchedule(token, () => this.view.setIsLoading(false));
  }

  // Gets the schedule again after a change, such as a new class, without the
  // loading message, so the grid on screen stays until the new one arrives.
  public async reloadSchedule(token: string) {
    await this.fetchSchedule(token);
  }

  // Shows only the newest request's schedule. A leader can add a class while
  // the first load is still out, and an older answer arriving last would hide it.
  private async fetchSchedule(token: string, cleanupOperation?: () => void) {
    const request = ++this.latestRequest;
    await this.doFailureReportingOperation(async () => {
      const schedule = await this.classService.listSchedule(token);
      if (request === this.latestRequest) {
        this.view.setSchedule(schedule);
      }
    }, cleanupOperation);
  }
}
