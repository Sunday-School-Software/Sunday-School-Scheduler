import type { ScheduledClass } from "../model/Schedule.ts";
import { ClassService } from "../model/service/ClassService.ts";
import { SignedInPresenter, type SignedInView } from "./Presenter.ts";

export interface ScheduleView extends SignedInView {
  setIsLoading: (isLoading: boolean) => void;
  setSchedule: (schedule: ScheduledClass[]) => void;
}

export class SchedulePresenter extends SignedInPresenter<ScheduleView> {
  private _classService = new ClassService();

  public constructor(view: ScheduleView) {
    super(view);
  }

  public get classService() {
    return this._classService;
  }

  public async loadSchedule(token: string) {
    this.view.setIsLoading(true);
    await this.doFailureReportingOperation(
      async () => {
        this.view.setSchedule(await this.classService.listSchedule(token));
      },
      () => this.view.setIsLoading(false),
    );
  }
}
