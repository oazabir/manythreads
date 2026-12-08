# Mark a message important or urgent

Most messages need no mark. When one does, you can label it **Important** or **Urgent** before you send it, ask the people who read it to press an
**Acknowledge** button, and (for an urgent message) have manythreads remind the people it is for until they answer. This works for a message you write in a
channel or in a direct message. It does not work for a reply inside a thread, a voice message or a scheduled message.

An **acknowledgement** is a button a reader presses to say "I have seen this". **Persistent notifications** are repeat alerts: the people the message is for are
told again every 5 minutes (up to 10 times) until they acknowledge the message or reply to it.

## Mark a message

1. Click in the message box. The formatting bar appears above the text.
2. Press the round **Message priority** button at the right end of the bar (the circle with an "i").
3. In the **Message priority** window choose one of three levels. The chosen one has a tick.
   - **Standard**: no mark. This is the normal message.
   - **Important**: a blue label.
   - **Urgent**: a red label.
4. Switch on what you need:
   - **Request acknowledgement** puts an Acknowledge button on your message. It can be used with Important and Urgent.
   - **Send persistent notifications** repeats the alert to the people the message is for. It can only be switched on with Urgent. With any other level the switch is
     greyed out and the window says why.
5. Press **Apply**. (**Cancel**, or the Escape key, closes the window and throws the changes away.)
6. Write your message and send it as usual.

The button now shows the level in colour, with its name beside it ("Urgent"), and a screen reader reads it as, for example, "Message priority: Urgent,
acknowledgement requested". The choice is for **one message**: once that message is sent the button goes back to Standard. It stays while you are still writing, even if
you click out of the box.

### Who the persistent notifications go to

- In a **direct message** they go to the other person.
- In a **channel** they go to the people your message mentions (for example `@nadia`). If your message mentions nobody, the window tells you
  "Mention at least one person in your message" and Apply waits. `@channel` and `@here` count, up to 50 people; a message for more people is refused with a sentence that
  says so.
- If you delete the mention after pressing Apply, the message is not sent; the box tells you why and keeps your text.
- If the server still refuses the message (for example the only person mentioned is a bot), it stays in the list as "Not sent" with the reason. You can send it again
  without the repeats, keeping the label.

The reminders stop when the person acknowledges the message (if you asked for that), replies in the thread or, in a direct message, sends you a message; when you delete the message; when the person can no longer read the channel; or after 10 reminders. A reminder follows a person's Do not disturb setting the same way a mention does, and muting the channel does not silence it.

## What readers see

- A small label, **URGENT** or **IMPORTANT**, sits beside the time of the message.
- If you asked for an acknowledgement, a line under the text shows an **Acknowledge** button. After a reader presses it the button turns into **Acknowledged** with an
  **Undo** link, and the line shows how many people have acknowledged ("3 acknowledged") with the faces of the newest five.
- Press the count to see everyone who acknowledged and when. The author sees the same list.
- While nobody has acknowledged, the author sees "Waiting for acknowledgement".
- A deleted message shows none of this.

Bots cannot acknowledge a message, and a bot's own messages cannot carry a mark. Editing a message keeps its mark; forwarding it does not copy the mark.

## Good to know

- A message with a mark is a normal message in every other way: it can be edited, reacted to, pinned and replied to.
- Send later is greyed out while a mark is chosen, because a scheduled message does not carry one. Choose Standard first, or send the message now.
