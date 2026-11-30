import type { Caller } from "../model/Caller.ts";
import { AuthService } from "../model/service/AuthService.ts";
import { UserService } from "../model/service/UserService.ts";
import { SignedInPresenter, type SignedInView } from "./Presenter.ts";

export interface SignedInLayoutView extends SignedInView {
  setCaller: (caller: Caller) => void;
}

// Finds out who's signed in, so leaders get the schedule, and signs them out.
export class SignedInLayoutPresenter extends SignedInPresenter<SignedInLayoutView> {
  private _authService = new AuthService();
  private _userService = new UserService();

  public constructor(view: SignedInLayoutView) {
    super(view);
  }

  public get authService() {
    return this._authService;
  }

  public get userService() {
    return this._userService;
  }

  public async loadCaller(token: string) {
    await this.doFailureReportingOperation(async () => {
      this.view.setCaller(await this.userService.getCaller(token));
    });
  }

  // Signs the user out on this device even if the API call fails, so the
  // Sign out button always works. cognito-local, for one, can't sign anyone out.
  public async logOut(token: string) {
    try {
      await this.authService.logout(token);
    } catch {
      // Nothing the user can do about it, and they asked to leave.
    }
    this.view.clearSession();
    this.view.navigateToLogin();
  }
}
