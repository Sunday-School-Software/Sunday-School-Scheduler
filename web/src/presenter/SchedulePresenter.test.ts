import { beforeEach, describe, it } from "@jest/globals";
import { anything, deepEqual, instance, mock, spy, verify, when } from "@typestrong/ts-mockito";
import { ApiError, GENERIC_ERROR_MESSAGE, UnauthorizedError } from "../model/errors.ts";
import type { ScheduledClass } from "../model/Schedule.ts";
import { ClassService } from "../model/service/ClassService.ts";
import { SchedulePresenter, type ScheduleView } from "./SchedulePresenter.ts";

describe("SchedulePresenter", () => {
  let mockView: ScheduleView;
  let mockClassService: ClassService;
  let presenter: SchedulePresenter;

  beforeEach(() => {
    mockView = mock<ScheduleView>();
    mockClassService = mock<ClassService>();

    const presenterSpy = spy(new SchedulePresenter(instance(mockView)));
    when(presenterSpy.classService).thenReturn(instance(mockClassService));
    presenter = instance(presenterSpy);
  });

  describe("loadSchedule", () => {
    const schedule: ScheduledClass[] = [
      {
        classId: "c1",
        name: "Gospel Doctrine",
        date: "2026-12-06",
        numTeachers: 1,
        coverage: "covered",
        teachers: [{ personId: "p1", personName: "Teacher A", status: "confirmed" }],
      },
      {
        classId: "c2",
        name: "Youth Sunday School",
        date: "2026-12-06",
        numTeachers: 2,
        coverage: "uncovered",
        teachers: [],
      },
    ];

    it("shows the schedule it gets with the token", async () => {
      when(mockClassService.listSchedule("token-123")).thenResolve(schedule);

      await presenter.loadSchedule("token-123");

      verify(mockView.setIsLoading(true)).calledBefore(mockClassService.listSchedule(anything()));
      verify(mockView.setSchedule(deepEqual(schedule))).calledBefore(mockView.setIsLoading(false));
      verify(mockView.setIsLoading(false)).once();
      verify(mockView.displayErrorMessage(anything())).never();
    });

    it("shows an empty schedule when there are no classes", async () => {
      when(mockClassService.listSchedule(anything())).thenResolve([]);

      await presenter.loadSchedule("token-123");

      verify(mockView.setSchedule(deepEqual([]))).once();
      verify(mockView.displayErrorMessage(anything())).never();
    });

    it.each([
      [
        "the API's message for an ApiError",
        new ApiError("Only leaders can do that."),
        "Only leaders can do that.",
      ],
      ["the generic message when the API fails", new ApiError(), GENERIC_ERROR_MESSAGE],
      ["the generic message for other errors", new Error("internal detail"), GENERIC_ERROR_MESSAGE],
    ])("shows %s and no schedule", async (_, error, message) => {
      when(mockClassService.listSchedule(anything())).thenReject(error);

      await presenter.loadSchedule("token-123");

      verify(mockView.displayErrorMessage(message)).once();
      verify(mockView.setSchedule(anything())).never();
      verify(mockView.setIsLoading(false)).once();
    });

    it("returns to the login screen without an error when the API rejects the token", async () => {
      when(mockClassService.listSchedule(anything())).thenReject(new UnauthorizedError());

      await presenter.loadSchedule("token-123");

      verify(mockView.clearSession()).calledBefore(mockView.navigateToLogin());
      verify(mockView.displayErrorMessage(anything())).never();
      verify(mockView.setSchedule(anything())).never();
    });
  });
});
