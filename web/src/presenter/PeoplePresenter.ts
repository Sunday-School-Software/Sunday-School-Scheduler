import type { Person } from "../model/Person.ts";
import { UserService } from "../model/service/UserService.ts";
import { SignedInPresenter, type SignedInView } from "./Presenter.ts";

export interface PeopleView extends SignedInView {
  setIsLoading: (isLoading: boolean) => void;
  setPeople: (people: Person[]) => void;
}

export class PeoplePresenter extends SignedInPresenter<PeopleView> {
  private _userService = new UserService();
  private latestRequest = 0;

  public constructor(view: PeopleView) {
    super(view);
  }

  public get userService() {
    return this._userService;
  }

  public async loadPeople(token: string) {
    this.view.setIsLoading(true);
    await this.fetchPeople(token, () => this.view.setIsLoading(false));
  }

  // Gets everyone again after someone is added, without the loading message,
  // so the list on screen stays until the new one arrives.
  public async reloadPeople(token: string) {
    await this.fetchPeople(token);
  }

  // Shows only the newest request's list. A leader can add someone while the
  // first load is still out, and an older answer arriving last would hide them.
  private async fetchPeople(token: string, cleanupOperation?: () => void) {
    const request = ++this.latestRequest;
    await this.doFailureReportingOperation(async () => {
      const people = await this.userService.listPeople(token);
      if (request === this.latestRequest) {
        this.view.setPeople(people);
      }
    }, cleanupOperation);
  }
}
