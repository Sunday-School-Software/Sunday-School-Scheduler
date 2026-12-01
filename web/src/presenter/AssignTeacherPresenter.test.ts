import { beforeEach, describe, it } from "@jest/globals";
import { anything, deepEqual, instance, mock, spy, verify, when } from "@typestrong/ts-mockito";
import { ApiError, GENERIC_ERROR_MESSAGE, UnauthorizedError } from "../model/errors.ts";
import type { Person } from "../model/Person.ts";
import type { Class, ScheduledTeacher } from "../model/Schedule.ts";
import { ClassService } from "../model/service/ClassService.ts";
import { UserService } from "../model/service/UserService.ts";
import { AssignTeacherPresenter, type AssignTeacherView } from "./AssignTeacherPresenter.ts";

describe("AssignTeacherPresenter", () => {
  let mockView: AssignTeacherView;
  let mockClassService: ClassService;
  let mockUserService: UserService;
  let presenter: AssignTeacherPresenter;

  const scheduled: Class = { classId: "c1", name: "Gospel Doctrine", date: "2026-12-06", numTeachers: 1 };
  const teacherA: ScheduledTeacher = { personId: "p1", personName: "Teacher A", status: "confirmed" };
  const teacherB: Person = { personId: "p2", name: "Teacher B", role: "teacher" };

  beforeEach(() => {
    mockView = mock<AssignTeacherView>();
    mockClassService = mock<ClassService>();
    mockUserService = mock<UserService>();

    const presenterSpy = spy(new AssignTeacherPresenter(instance(mockView)));
    when(presenterSpy.classService).thenReturn(instance(mockClassService));
    when(presenterSpy.userService).thenReturn(instance(mockUserService));
    presenter = instance(presenterSpy);
  });

  describe("loadPeople", () => {
    it("shows the people it gets with the token", async () => {
      when(mockUserService.listPeople("token-123")).thenResolve([teacherB]);

      await presenter.loadPeople("token-123");

      verify(mockView.setPeople(deepEqual([teacherB]))).once();
      verify(mockView.displayErrorMessage(anything())).never();
    });

    it("shows the generic message and no people when the API fails", async () => {
      when(mockUserService.listPeople(anything())).thenReject(new ApiError());

      await presenter.loadPeople("token-123");

      verify(mockView.displayErrorMessage(GENERIC_ERROR_MESSAGE)).once();
      verify(mockView.setPeople(anything())).never();
    });
  });

  describe("assign", () => {
    it("assigns the person to the class with the token, then says so", async () => {
      when(mockClassService.assignTeacher("token-123", "c1", "p2")).thenResolve();

      await presenter.assign("token-123", scheduled, teacherB);

      verify(mockView.setIsSaving(true)).calledBefore(
        mockClassService.assignTeacher(anything(), anything(), anything()),
      );
      verify(mockView.teacherSaved("Assigned Teacher B to Gospel Doctrine on December 6, 2026.")).calledBefore(
        mockView.setIsSaving(false),
      );
      verify(mockView.setIsSaving(false)).once();
      verify(mockView.displayErrorMessage(anything())).never();
    });

    it("shows the API's message and saves nothing when the API refuses", async () => {
      const message = "That class already has all the teachers it needs. Replace one of them instead.";
      when(mockClassService.assignTeacher(anything(), anything(), anything())).thenReject(new ApiError(message));

      await presenter.assign("token-123", scheduled, teacherB);

      verify(mockView.displayErrorMessage(message)).once();
      verify(mockView.teacherSaved(anything())).never();
      verify(mockView.setIsSaving(false)).once();
    });

    it("shows the generic message when something unexpected fails", async () => {
      when(mockClassService.assignTeacher(anything(), anything(), anything())).thenReject(
        new Error("internal detail"),
      );

      await presenter.assign("token-123", scheduled, teacherB);

      verify(mockView.displayErrorMessage(GENERIC_ERROR_MESSAGE)).once();
      verify(mockView.teacherSaved(anything())).never();
    });

    it("returns to the login screen without an error when the API rejects the token", async () => {
      when(mockClassService.assignTeacher(anything(), anything(), anything())).thenReject(new UnauthorizedError());

      await presenter.assign("token-123", scheduled, teacherB);

      verify(mockView.clearSession()).calledBefore(mockView.navigateToLogin());
      verify(mockView.displayErrorMessage(anything())).never();
      verify(mockView.teacherSaved(anything())).never();
    });
  });

  describe("reassign", () => {
    it("replaces the teacher with the person, then says so", async () => {
      when(mockClassService.reassignTeacher("token-123", "c1", "p1", "p2")).thenResolve();

      await presenter.reassign("token-123", scheduled, teacherA, teacherB);

      verify(mockView.setIsSaving(true)).calledBefore(
        mockClassService.reassignTeacher(anything(), anything(), anything(), anything()),
      );
      verify(
        mockView.teacherSaved("Replaced Teacher A with Teacher B in Gospel Doctrine on December 6, 2026."),
      ).calledBefore(mockView.setIsSaving(false));
      verify(mockView.displayErrorMessage(anything())).never();
    });

    it("shows the API's message and saves nothing when the teacher isn't assigned anymore", async () => {
      const message = "That person isn't assigned to that class.";
      when(mockClassService.reassignTeacher(anything(), anything(), anything(), anything())).thenReject(
        new ApiError(message),
      );

      await presenter.reassign("token-123", scheduled, teacherA, teacherB);

      verify(mockView.displayErrorMessage(message)).once();
      verify(mockView.teacherSaved(anything())).never();
      verify(mockView.setIsSaving(false)).once();
    });
  });

  describe("recordResponse", () => {
    it("records the teacher's confirmation with the token, then says so", async () => {
      when(mockClassService.recordResponse("token-123", "c1", "p1", "confirmed")).thenResolve();

      await presenter.recordResponse("token-123", scheduled, teacherA, "confirmed");

      verify(mockView.setIsSaving(true)).calledBefore(
        mockClassService.recordResponse(anything(), anything(), anything(), anything()),
      );
      verify(
        mockView.teacherSaved("Recorded that Teacher A confirmed for Gospel Doctrine on December 6, 2026."),
      ).calledBefore(mockView.setIsSaving(false));
      verify(mockView.displayErrorMessage(anything())).never();
    });

    it("says the teacher asked for a substitute", async () => {
      when(mockClassService.recordResponse("token-123", "c1", "p1", "substitute requested")).thenResolve();

      await presenter.recordResponse("token-123", scheduled, teacherA, "substitute requested");

      verify(
        mockView.teacherSaved(
          "Recorded that Teacher A asked for a substitute for Gospel Doctrine on December 6, 2026.",
        ),
      ).once();
    });

    it("shows the API's message and saves nothing when the teacher isn't assigned anymore", async () => {
      const message = "That person isn't assigned to that class.";
      when(mockClassService.recordResponse(anything(), anything(), anything(), anything())).thenReject(
        new ApiError(message),
      );

      await presenter.recordResponse("token-123", scheduled, teacherA, "confirmed");

      verify(mockView.displayErrorMessage(message)).once();
      verify(mockView.teacherSaved(anything())).never();
      verify(mockView.setIsSaving(false)).once();
    });

    it("returns to the login screen without an error when the API rejects the token", async () => {
      when(mockClassService.recordResponse(anything(), anything(), anything(), anything())).thenReject(
        new UnauthorizedError(),
      );

      await presenter.recordResponse("token-123", scheduled, teacherA, "confirmed");

      verify(mockView.clearSession()).calledBefore(mockView.navigateToLogin());
      verify(mockView.displayErrorMessage(anything())).never();
    });
  });
});
