import { formatDate } from "../dates.ts";
import type { Class } from "../model/Schedule.ts";
import { ClassService } from "../model/service/ClassService.ts";
import { SignedInPresenter, type SignedInView } from "./Presenter.ts";

export interface AddClassView extends SignedInView {
  setIsSaving: (isSaving: boolean) => void;
  displaySuccessMessage: (message: string) => void;
  classAdded: (added: Class) => void;
}

export class AddClassPresenter extends SignedInPresenter<AddClassView> {
  private _classService = new ClassService();

  public constructor(view: AddClassView) {
    super(view);
  }

  public get classService() {
    return this._classService;
  }

  // The API checks the details, and its 400 message says what to fix.
  public async addClass(token: string, name: string, date: string, numTeachers: number) {
    this.view.setIsSaving(true);
    await this.doFailureReportingOperation(
      async () => {
        const added = await this.classService.createClass(token, name, date, numTeachers);
        this.view.displaySuccessMessage(`Added ${added.name} on ${formatDate(added.date)}.`);
        this.view.classAdded(added);
      },
      () => this.view.setIsSaving(false),
    );
  }
}
