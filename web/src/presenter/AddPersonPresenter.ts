import { UserService } from "../model/service/UserService.ts";
import { SignedInPresenter, type SignedInView } from "./Presenter.ts";

export interface AddPersonView extends SignedInView {
  setIsSaving: (isSaving: boolean) => void;
  displaySuccessMessage: (message: string) => void;
  personAdded: () => void;
}

export class AddPersonPresenter extends SignedInPresenter<AddPersonView> {
  private _userService = new UserService();

  public constructor(view: AddPersonView) {
    super(view);
  }

  public get userService() {
    return this._userService;
  }

  // The API checks the details, and its 400 and 409 messages say what to fix,
  // such as an email someone already has. A blank email means the person has none.
  public async addPerson(token: string, name: string, email: string) {
    this.view.setIsSaving(true);
    await this.doFailureReportingOperation(
      async () => {
        const added = await this.userService.createPerson(token, name, email.trim() || undefined);
        this.view.displaySuccessMessage(`Added ${added.name}. They can now be assigned to a class.`);
        this.view.personAdded();
      },
      () => this.view.setIsSaving(false),
    );
  }
}
