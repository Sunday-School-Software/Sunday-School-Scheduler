import { beforeEach, describe, it } from "@jest/globals";
import { anything, instance, mock, spy, verify, when } from "@typestrong/ts-mockito";
import { ApiError, GENERIC_ERROR_MESSAGE, UnauthorizedError } from "../model/errors.ts";
import type { Person } from "../model/Person.ts";
import { UserService } from "../model/service/UserService.ts";
import { AddPersonPresenter, type AddPersonView } from "./AddPersonPresenter.ts";

describe("AddPersonPresenter", () => {
  let mockView: AddPersonView;
  let mockUserService: UserService;
  let presenter: AddPersonPresenter;

  const added: Person = { personId: "p9", name: "Teacher Z", role: "teacher" };

  beforeEach(() => {
    mockView = mock<AddPersonView>();
    mockUserService = mock<UserService>();

    const presenterSpy = spy(new AddPersonPresenter(instance(mockView)));
    when(presenterSpy.userService).thenReturn(instance(mockUserService));
    presenter = instance(presenterSpy);
  });

  it("creates the person with the token, then says so and tells the view", async () => {
    when(mockUserService.createPerson("token-123", "Teacher Z", "z@example.com")).thenResolve(added);

    await presenter.addPerson("token-123", "Teacher Z", "z@example.com");

    verify(mockView.setIsSaving(true)).calledBefore(mockUserService.createPerson(anything(), anything(), anything()));
    verify(mockView.displaySuccessMessage("Added Teacher Z. They can now be assigned to a class.")).once();
    verify(mockView.personAdded()).calledBefore(mockView.setIsSaving(false));
    verify(mockView.setIsSaving(false)).once();
    verify(mockView.displayErrorMessage(anything())).never();
  });

  it("sends no email when the field is blank", async () => {
    when(mockUserService.createPerson("token-123", "Teacher Z", undefined)).thenResolve(added);

    await presenter.addPerson("token-123", "Teacher Z", "   ");

    verify(mockUserService.createPerson("token-123", "Teacher Z", undefined)).once();
    verify(mockView.personAdded()).once();
  });

  it("shows the API's message and adds nothing when someone already has the email (409)", async () => {
    when(mockUserService.createPerson(anything(), anything(), anything())).thenReject(
      new ApiError("Teacher B already has that email address."),
    );

    await presenter.addPerson("token-123", "Teacher Z", "b@example.com");

    verify(mockView.displayErrorMessage("Teacher B already has that email address.")).once();
    verify(mockView.personAdded()).never();
    verify(mockView.displaySuccessMessage(anything())).never();
    verify(mockView.setIsSaving(false)).once();
  });

  it("shows the generic message when something unexpected fails", async () => {
    when(mockUserService.createPerson(anything(), anything(), anything())).thenReject(new Error("internal detail"));

    await presenter.addPerson("token-123", "Teacher Z", "");

    verify(mockView.displayErrorMessage(GENERIC_ERROR_MESSAGE)).once();
    verify(mockView.personAdded()).never();
    verify(mockView.setIsSaving(false)).once();
  });

  it("returns to the login screen without an error when the API rejects the token", async () => {
    when(mockUserService.createPerson(anything(), anything(), anything())).thenReject(new UnauthorizedError());

    await presenter.addPerson("token-123", "Teacher Z", "");

    verify(mockView.clearSession()).calledBefore(mockView.navigateToLogin());
    verify(mockView.displayErrorMessage(anything())).never();
    verify(mockView.setIsSaving(false)).once();
  });
});
