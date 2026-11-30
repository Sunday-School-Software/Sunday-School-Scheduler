import { beforeEach, describe, it } from "@jest/globals";
import { anything, deepEqual, instance, mock, spy, verify, when } from "@typestrong/ts-mockito";
import type { Caller } from "../model/Caller.ts";
import { ApiError, GENERIC_ERROR_MESSAGE, UnauthorizedError } from "../model/errors.ts";
import { AuthService } from "../model/service/AuthService.ts";
import { UserService } from "../model/service/UserService.ts";
import { SignedInLayoutPresenter, type SignedInLayoutView } from "./SignedInLayoutPresenter.ts";

describe("SignedInLayoutPresenter", () => {
  let mockView: SignedInLayoutView;
  let mockAuthService: AuthService;
  let mockUserService: UserService;
  let presenter: SignedInLayoutPresenter;

  beforeEach(() => {
    mockView = mock<SignedInLayoutView>();
    mockAuthService = mock<AuthService>();
    mockUserService = mock<UserService>();

    const presenterSpy = spy(new SignedInLayoutPresenter(instance(mockView)));
    when(presenterSpy.authService).thenReturn(instance(mockAuthService));
    when(presenterSpy.userService).thenReturn(instance(mockUserService));
    presenter = instance(presenterSpy);
  });

  describe("loadCaller", () => {
    it("gives the view the caller it gets with the token", async () => {
      const caller: Caller = { name: "Sister Lee", role: "leader" };
      when(mockUserService.getCaller("token-123")).thenResolve(caller);

      await presenter.loadCaller("token-123");

      verify(mockView.setCaller(deepEqual(caller))).once();
      verify(mockView.displayErrorMessage(anything())).never();
    });

    it.each([
      [
        "the API's message for an ApiError",
        new ApiError("Verify your email address before you continue."),
        "Verify your email address before you continue.",
      ],
      ["the generic message for other errors", new Error("internal detail"), GENERIC_ERROR_MESSAGE],
    ])("shows %s and no page", async (_, error, message) => {
      when(mockUserService.getCaller(anything())).thenReject(error);

      await presenter.loadCaller("token-123");

      verify(mockView.displayErrorMessage(message)).once();
      verify(mockView.setCaller(anything())).never();
    });

    it("returns to the login screen without an error when the API rejects the token", async () => {
      when(mockUserService.getCaller(anything())).thenReject(new UnauthorizedError());

      await presenter.loadCaller("token-123");

      verify(mockView.clearSession()).calledBefore(mockView.navigateToLogin());
      verify(mockView.displayErrorMessage(anything())).never();
      verify(mockView.setCaller(anything())).never();
    });
  });

  describe("logOut", () => {
    it("signs out with the token, clears the session and returns to the login screen", async () => {
      await presenter.logOut("token-123");

      verify(mockAuthService.logout("token-123")).calledBefore(mockView.clearSession());
      verify(mockView.clearSession()).once();
      verify(mockView.navigateToLogin()).once();
    });

    it.each([
      ["the API fails", new ApiError("Couldn't sign out. Please try again.")],
      ["the token was already rejected", new UnauthorizedError()],
    ])("still signs out on this device when %s", async (_, error) => {
      when(mockAuthService.logout(anything())).thenReject(error);

      await presenter.logOut("token-123");

      verify(mockView.clearSession()).once();
      verify(mockView.navigateToLogin()).once();
      verify(mockView.displayErrorMessage(anything())).never();
    });
  });
});
