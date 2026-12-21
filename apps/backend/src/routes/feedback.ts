import { Router } from 'express';

const router = Router();

const categories = {
  bug: 'Bug report',
  suggestion: 'Suggestion',
  other: 'Other feedback',
} as const;

type FeedbackCategory = keyof typeof categories;

function isFeedbackCategory(value: unknown): value is FeedbackCategory {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(categories, value)
  );
}

router.post('/', async (req, res) => {
  const { category, message } = req.body ?? {};

  if (!isFeedbackCategory(category)) {
    return res.status(400).json({ error: 'Choose a valid feedback category' });
  }
  if (typeof message !== 'string' || message.trim().length < 10) {
    return res
      .status(400)
      .json({ error: 'Feedback must be at least 10 characters long' });
  }
  if (message.trim().length > 5000) {
    return res
      .status(400)
      .json({ error: 'Feedback must be 5000 characters or fewer' });
  }

  const token = process.env.FEEDBACK_GITHUB_TOKEN;
  if (!token) {
    return res
      .status(503)
      .json({ error: 'Feedback submission is not configured' });
  }

  const repository =
    process.env.FEEDBACK_GITHUB_REPOSITORY ?? 'Esbeevybz/smile4money';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    return res
      .status(500)
      .json({ error: 'Feedback submission is not configured correctly' });
  }

  try {
    const response = await fetch(
      `https://api.github.com/repos/${repository}/issues`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: `User feedback: ${categories[category]}`,
          body: `Submitted through the in-app feedback form.\n\n## ${categories[category]}\n\n${message.trim()}`,
        }),
      },
    );

    if (!response.ok) {
      console.error(
        `Feedback issue creation failed with GitHub status ${response.status}`,
      );
      return res
        .status(502)
        .json({ error: 'Unable to submit feedback right now' });
    }

    const issue = (await response.json()) as { html_url?: string };
    if (!issue.html_url) {
      console.error('Feedback issue creation returned no issue URL');
      return res
        .status(502)
        .json({ error: 'Unable to submit feedback right now' });
    }
    return res.status(201).json({ issueUrl: issue.html_url });
  } catch (error) {
    console.error('Feedback issue creation failed', error);
    return res
      .status(502)
      .json({ error: 'Unable to submit feedback right now' });
  }
});

export default router;
