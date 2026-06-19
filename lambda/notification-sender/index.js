/**
 * Lambda: notification-sender
 *
 * Trigger: EventBridge custom bus rule — matches event pattern:
 *   { "source": ["orderflow.api"], "detail-type": ["OrderCompleted"] }
 *
 * What it does:
 *   1. Receives the OrderCompleted event from EventBridge
 *   2. Sends an email notification via SES
 *   3. Publishes to an SNS topic for downstream integrations
 *   4. Logs structured output for CloudWatch Logs Insights
 *
 * Practice points:
 *   - EventBridge event pattern matching
 *   - SES email sending (requires verified email address)
 *   - SNS publish
 *   - Lambda with IAM role for SES + SNS access
 */

const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');
const { SNSClient, PublishCommand } = require('@aws-sdk/client-sns');

const ses = new SESClient({ region: process.env.AWS_REGION || 'us-east-1' });
const sns = new SNSClient({ region: process.env.AWS_REGION || 'us-east-1' });

// ── Send Email via SES ────────────────────────────────────────────────────────
async function sendEmail({ userEmail, orderId, totalAmount }) {
  const senderEmail = process.env.SES_SENDER_EMAIL;
  if (!senderEmail) {
    console.warn(JSON.stringify({ message: 'SES_SENDER_EMAIL not set, skipping email' }));
    return;
  }

  const command = new SendEmailCommand({
    Source: senderEmail,
    Destination: { ToAddresses: [userEmail] },
    Message: {
      Subject: { Data: `✅ Your OrderFlow order is confirmed! (#${orderId.slice(0, 8)})` },
      Body: {
        Html: {
          Data: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #4f9cf9;">Order Confirmed! 🎉</h2>
              <p>Your order <strong>#${orderId.slice(0, 8)}</strong> has been successfully processed.</p>
              <table style="width:100%; border-collapse: collapse; margin: 20px 0;">
                <tr style="background: #f5f5f5;">
                  <td style="padding: 12px; font-weight: bold;">Order ID</td>
                  <td style="padding: 12px; font-family: monospace;">${orderId}</td>
                </tr>
                <tr>
                  <td style="padding: 12px; font-weight: bold;">Total Amount</td>
                  <td style="padding: 12px; color: #48bb78; font-weight: bold;">$${parseFloat(totalAmount).toFixed(2)}</td>
                </tr>
              </table>
              <p style="color: #666; font-size: 12px;">Processed by OrderFlow — AWS DevOps Practice Platform</p>
            </div>
          `,
        },
      },
    },
  });

  await ses.send(command);
  console.log(JSON.stringify({ message: 'SES email sent', userEmail, orderId }));
}

// ── Publish to SNS ────────────────────────────────────────────────────────────
async function publishToSns(detail) {
  const topicArn = process.env.SNS_TOPIC_ARN;
  if (!topicArn) {
    console.warn(JSON.stringify({ message: 'SNS_TOPIC_ARN not set, skipping SNS publish' }));
    return;
  }

  await sns.send(new PublishCommand({
    TopicArn: topicArn,
    Subject: 'OrderCompleted',
    Message: JSON.stringify(detail),
    MessageAttributes: {
      eventType: { DataType: 'String', StringValue: 'OrderCompleted' },
    },
  }));

  console.log(JSON.stringify({ message: 'SNS published', topicArn, orderId: detail.orderId }));
}

// ── Handler ───────────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  console.log(JSON.stringify({ message: 'notification-sender triggered', event }));

  // EventBridge puts the payload in event.detail
  const detail = event.detail || {};
  const { orderId, userId, userEmail, totalAmount, completedAt } = detail;

  if (!orderId) {
    console.error(JSON.stringify({ message: 'Missing orderId in event detail', event }));
    return { statusCode: 400, body: 'Missing orderId' };
  }

  try {
    // Run both in parallel
    await Promise.allSettled([
      sendEmail({ userEmail, orderId, totalAmount }),
      publishToSns(detail),
    ]);

    console.log(JSON.stringify({
      message: 'Notifications sent',
      orderId,
      userId,
      completedAt,
    }));

    return { statusCode: 200, body: 'Notifications sent' };

  } catch (err) {
    console.error(JSON.stringify({ message: 'Notification error', error: err.message }));
    throw err;
  }
};
