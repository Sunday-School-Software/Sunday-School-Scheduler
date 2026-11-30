import { beforeEach, describe, it } from "@jest/globals";
import { anything, deepEqual, instance, mock, spy, verify, when } from "@typestrong/ts-mockito";
import { ApiError, GENERIC_ERROR_MESSAGE, UnauthorizedError } from "../model/errors.ts";
import type { Class } from "../model/Schedule.ts";
import { ClassService } from "../model/service/ClassService.ts";
import { AddClassPresenter, type AddClassView } from "./AddClassPresenter.ts";

describe("AddClassPresenter", () => {
  let mockView: AddClassView;
  let mockClassService: ClassService;
  let presenter: AddClassPresenter;

  const added: Class = { classId: "c1", name: "Gospel Doctrine", date: "2026-12-06", numTeachers: 2 };

  beforeEach(() => {
    mockView = mock<AddClassView>();
    mockClassService = mock<ClassService>();

    const presenterSpy = spy(new AddClassPresenter(instance(mockView)));
    when(presenterSpy.classService).thenReturn(instance(mockClassService));
    presenter = instance(presenterSpy);
  });

  it("creates the class with the token, then says so and hands the view the class", async () => {
    when(mockClassService.createClass("token-123", "Gospel Doctrine", "2026-12-06", 2)).thenResolve(added);

    await presenter.addClass("token-123", "Gospel Doctrine", "2026-12-06", 2);

    verify(mockView.setIsSaving(true)).calledBefore(
      mockClassService.createClass(anything(), anything(), anything(), anything()),
    );
    verify(mockView.displaySuccessMessage("Added Gospel Doctrine on December 6, 2026.")).once();
    verify(mockView.classAdded(deepEqual(added))).calledBefore(mockView.setIsSaving(false));
    verify(mockView.setIsSaving(false)).once();
    verify(mockView.displayErrorMessage(anything())).never();
  });

  it("shows the API's message and adds nothing when the API rejects the details with 400", async () => {
    when(mockClassService.createClass(anything(), anything(), anything(), anything())).thenReject(
      new ApiError("The date must be a Sunday, written YYYY-MM-DD."),
    );

    await presenter.addClass("token-123", "Gospel Doctrine", "2026-12-07", 1);

    verify(mockView.displayErrorMessage("The date must be a Sunday, written YYYY-MM-DD.")).once();
    verify(mockView.classAdded(anything())).never();
    verify(mockView.displaySuccessMessage(anything())).never();
    verify(mockView.setIsSaving(false)).once();
  });

  it("shows the generic message when something unexpected fails", async () => {
    when(mockClassService.createClass(anything(), anything(), anything(), anything())).thenReject(
      new Error("internal detail"),
    );

    await presenter.addClass("token-123", "Gospel Doctrine", "2026-12-06", 1);

    verify(mockView.displayErrorMessage(GENERIC_ERROR_MESSAGE)).once();
    verify(mockView.classAdded(anything())).never();
    verify(mockView.setIsSaving(false)).once();
  });

  it("returns to the login screen without an error when the API rejects the token", async () => {
    when(mockClassService.createClass(anything(), anything(), anything(), anything())).thenReject(
      new UnauthorizedError(),
    );

    await presenter.addClass("token-123", "Gospel Doctrine", "2026-12-06", 1);

    verify(mockView.clearSession()).calledBefore(mockView.navigateToLogin());
    verify(mockView.displayErrorMessage(anything())).never();
    verify(mockView.classAdded(anything())).never();
  });
});
