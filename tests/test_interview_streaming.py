from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock

import pytest

from app.agents import interviewer
from app.api import interview_ws
from app.models.interview import AnswerAssessment
from app.models.question import QuestionItem
from app.services import session_manager
from app.services.session_manager import SessionManager
from app.streaming import (
    SessionEventBus,
    emit_status_event,
    reset_stream_sink,
    set_stream_sink,
)


class FakeStreamingLLM:
    def __init__(self, chunks: list[str] | None = None, stream_error: Exception | None = None):
        self.chunks = chunks or []
        self.stream_error = stream_error
        self.chat_calls = 0
        self.stream_calls = 0

    async def chat(self, **_kwargs) -> str:
        self.chat_calls += 1
        return "fallback question"

    async def chat_stream(self, **_kwargs):
        self.stream_calls += 1
        for chunk in self.chunks:
            yield chunk
        if self.stream_error:
            raise self.stream_error


def _state() -> dict:
    return {
        "question_plan": [
            QuestionItem(
                id=1,
                content="请介绍一下你的项目。",
                skill_tags=["Python", "LangGraph"],
                difficulty="medium",
                reference_points=["项目架构"],
            )
        ],
        "current_question_index": 0,
        "conversation_history": [],
        "max_follow_ups": 2,
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("mode", "analyze_node", "plan_node"),
    [
        ("practice", "analyze_jd", "plan_questions"),
        ("professional", "parallel_analyze", "plan_questions_with_resume"),
    ],
)
async def test_interview_sends_only_complete_turns(monkeypatch, mode, analyze_node, plan_node):
    llm = FakeStreamingLLM(["第一段", "第二段"])
    state = _state()
    first_question = state["question_plan"][0]
    state["question_plan"].append(first_question.model_copy(update={"id": 2}))
    state["interview_mode"] = mode
    session_id = f"complete-turns-{mode}"
    config = {"configurable": {"thread_id": session_id}}
    websocket = AsyncMock()
    tracker = {"forwarded_end": False}

    async def analyze(_state):
        return {}

    async def plan(_state):
        await emit_status_event("planning_questions", "正在规划问题。")
        return {}

    async def assess(current_state):
        return {
            "assessments": [
                AnswerAssessment(
                    question_id=1,
                    score=7,
                    should_follow_up=current_state["follow_up_count"] == 0,
                )
            ]
        }

    async def sink(event: dict) -> None:
        await interview_ws._forward_session_event(websocket, session_id, tracker, {"event": event})

    monkeypatch.setattr(interviewer, "get_llm_client", lambda: llm)
    monkeypatch.setattr(session_manager, analyze_node, analyze)
    monkeypatch.setattr(session_manager, plan_node, plan)
    monkeypatch.setattr(session_manager, "assess_answer", assess)
    graph = SessionManager()._get_graph(mode)
    token = set_stream_sink(sink)
    try:
        result = await graph.ainvoke(state, config)
        assert await interview_ws._send_current_turn(websocket, result)
        for _ in range(2):
            await graph.aupdate_state(config, {"current_candidate_answer": "这是我的回答。"})
            result = await graph.ainvoke(None, config)
            assert await interview_ws._send_current_turn(websocket, result)
    finally:
        reset_stream_sink(token)

    assert not tracker["forwarded_end"]
    status, first, follow_up, second = [call.args[0] for call in websocket.send_json.await_args_list]
    assert (status["type"], status["stage"]) == ("status", "planning_questions")
    assert (first["type"], first["question_index"]) == ("question", 1)
    assert (follow_up["type"], follow_up["question_index"], follow_up["follow_up_number"]) == (
        "follow_up", 1, 1,
    )
    assert (second["type"], second["question_index"]) == ("question", 2)
    assert [message["content"] for message in (first, follow_up, second)] == ["第一段第二段"] * 3
    assert [message.content for message in result["conversation_history"]] == ["第一段第二段"] * 3
    assert llm.stream_calls == 3
    assert llm.chat_calls == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("stream_error", [RuntimeError("provider streaming unavailable"), None])
async def test_streaming_falls_back_to_chat_without_chunks(monkeypatch, stream_error):
    llm = FakeStreamingLLM(stream_error=stream_error)
    monkeypatch.setattr(interviewer, "get_llm_client", lambda: llm)
    sink = AsyncMock()
    token = set_stream_sink(sink)
    try:
        result = await interviewer.ask_question(_state())
    finally:
        reset_stream_sink(token)

    assert result["conversation_history"][0].content == "fallback question"
    sink.assert_not_awaited()
    assert llm.stream_calls == 1
    assert llm.chat_calls == 1


@pytest.mark.asyncio
async def test_streaming_propagates_error_after_partial_output(monkeypatch):
    llm = FakeStreamingLLM(["第一段"], stream_error=RuntimeError("stream interrupted"))
    monkeypatch.setattr(interviewer, "get_llm_client", lambda: llm)
    sink = AsyncMock()
    token = set_stream_sink(sink)
    try:
        with pytest.raises(RuntimeError, match="stream interrupted"):
            await interviewer.ask_question(_state())
    finally:
        reset_stream_sink(token)

    sink.assert_not_awaited()
    assert llm.chat_calls == 0


@pytest.mark.asyncio
async def test_ask_question_without_stream_sink_uses_chat(monkeypatch):
    llm = FakeStreamingLLM(["第一段", "第二段"])
    monkeypatch.setattr(interviewer, "get_llm_client", lambda: llm)

    result = await interviewer.ask_question(_state())

    assert result["conversation_history"][0].content == "fallback question"
    assert llm.chat_calls == 1
    assert llm.stream_calls == 0


@pytest.mark.asyncio
async def test_status_event_uses_the_same_transport_sink():
    events: list[dict] = []

    async def sink(event: dict) -> None:
        events.append(event)

    token = set_stream_sink(sink)
    try:
        await emit_status_event("planning_questions", "正在规划问题。")
    finally:
        reset_stream_sink(token)

    assert events == [
        {
            "type": "status",
            "stage": "planning_questions",
            "message": "正在规划问题。",
        }
    ]


@pytest.mark.asyncio
async def test_session_event_bus_fans_out_bounded_events():
    bus = SessionEventBus(max_queue_size=2)
    first = bus.subscribe()
    second = bus.subscribe()

    await bus.publish({"type": "status", "stage": "one", "message": "1"})
    await bus.publish({"type": "status", "stage": "two", "message": "2"})
    await bus.publish({"type": "status", "stage": "three", "message": "3"})

    assert (await first.get())["sequence"] == 2
    assert (await second.get())["event"]["stage"] == "two"

    bus.unsubscribe(second)
    await bus.publish({"type": "status", "stage": "four", "message": "4"})
    assert (await first.get())["sequence"] == 3


@pytest.mark.asyncio
async def test_background_answer_task_deduplicates_same_answer_id(monkeypatch):
    manager = SessionManager()
    session = manager.create_session(
        session_id="background-answer-session",
        jd_text="Python FastAPI LangGraph developer position",
    )
    data = manager._sessions[session.session_id]
    data.graph_started = True

    gate = __import__("asyncio").Event()
    calls = 0

    async def fake_submit(_session_id, _answer, *, stream_sink=None):
        nonlocal calls
        calls += 1
        await gate.wait()
        if stream_sink:
            await stream_sink({"type": "status", "stage": "done", "message": "done"})
        return {"interview_complete": False, "conversation_history": []}

    monkeypatch.setattr(manager, "submit_answer", fake_submit)
    first = manager.ensure_answer_task(session.session_id, "answer", "answer-1")
    second = manager.ensure_answer_task(session.session_id, "answer", "answer-1")
    assert first is second

    with pytest.raises(RuntimeError, match="Another answer"):
        manager.ensure_answer_task(session.session_id, "different", "answer-2")

    gate.set()
    result = await first
    assert result["interview_complete"] is False
    assert calls == 1

    cached = await manager.ensure_answer_task(session.session_id, "answer", "answer-1")
    assert cached["interview_complete"] is False
    assert calls == 1


@pytest.mark.asyncio
async def test_background_start_task_is_shared_and_publishes_events(monkeypatch):
    manager = SessionManager()
    session = manager.create_session(
        session_id="background-start-session",
        jd_text="Python FastAPI LangGraph developer position",
    )
    queue = manager.subscribe_events(session.session_id)
    calls = 0

    async def fake_start(_session_id, *, stream_sink=None):
        nonlocal calls
        calls += 1
        await stream_sink(
            {
                "event": "start",
                "stream_id": "stream-1",
                "kind": "question",
            }
        )
        await asyncio.sleep(0)
        await stream_sink(
            {
                "event": "end",
                "stream_id": "stream-1",
                "kind": "question",
                "content": "question",
                "done": True,
            }
        )
        return {"interview_complete": False}

    monkeypatch.setattr(manager, "start_interview_graph", fake_start)
    first = manager.ensure_start_task(session.session_id)
    second = manager.ensure_start_task(session.session_id)

    assert first is second
    result = await first
    first_event = await queue.get()
    second_event = await queue.get()

    assert result["interview_complete"] is False
    assert calls == 1
    assert first_event["event"]["event"] == "start"
    assert second_event["event"]["event"] == "end"
